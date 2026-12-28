import { SOURCE_REGISTRY_SEED, type FeedItem, type Publisher, type SourceRegistry, type Story, type StoryCluster } from "@biaslens/shared";
import { SafeFetcher, fetchFeed, selectDueFeeds, type FeedFetchResult, type FeedSyncState } from "@biaslens/ingestion";
import { runPipeline } from "@biaslens/core";
import type { Store } from "./store";
import { archiveRawPayload, archiveRetentionDays, type RawArchiveBucket } from "./archive";

export interface IngestionStoreExtensions {
  getFeedStates?(): Promise<Record<string, FeedSyncState>>;
  saveFeedResult?(feedId: string, result: FeedFetchResult): Promise<void>;
  saveIngestionRun?(run: IngestionRunSummary): Promise<void>;
}

export interface IngestionRunSummary {
  runId: string;
  startedAt: string;
  finishedAt: string;
  feedsAttempted: number;
  feedsOk: number;
  feedsNotModified: number;
  feedsError: number;
  feedsSkipped: number;
  rawItems: number;
  stories: number;
  clusters: number;
  errors: { feedId: string; errorClass?: string; errorMessage?: string }[];
}

export interface RunIngestionOptions {
  store: Store;
  registry?: SourceRegistry;
  env?: Record<string, string | undefined>;
  now?: () => Date;
  fetcher?: SafeFetcher;
  forceAll?: boolean;
  maxFeeds?: number;
  respectRobots?: boolean;
  /** Called once per ingest cycle with clusters that did not exist before this run (PRJ-5906). */
  onNewClusters?: (clusters: StoryCluster[], stories: Story[]) => Promise<unknown>;
  /** Private R2-compatible bucket for the content-addressed raw payload archive (PRJ-6089). */
  archiveBucket?: RawArchiveBucket;
}

export async function runIngestion(opts: RunIngestionOptions): Promise<IngestionRunSummary> {
  const registry = opts.registry ?? SOURCE_REGISTRY_SEED;
  const nowFn = opts.now ?? (() => new Date());
  const started = nowFn();
  const startedAt = started.toISOString();
  const env = opts.env ?? {};
  const ext = opts.store as Store & IngestionStoreExtensions;
  const states = ext.getFeedStates ? await ext.getFeedStates() : {};
  const quarantinedSources = new Set(((await opts.store.listSourceQuarantines?.(true)) ?? []).map((q) => q.sourceId));
  const dueAll = selectDueFeeds(registry, states, started, { maxFeeds: opts.maxFeeds ?? 50, forceAll: opts.forceAll });
  // Quarantined sources are skipped until released by admin (PRJ-6213).
  const due = quarantinedSources.size ? dueAll.filter((d) => !quarantinedSources.has(d.feed.sourceId)) : dueAll;
  const fetcher = opts.fetcher ?? new SafeFetcher({ timeoutMs: 12_000, retries: 1, perHostMinIntervalMs: 1500 });
  const publisherById = new Map(registry.publishers.map((p) => [p.id, p]));
  const items: { item: FeedItem; feed: (typeof registry.feeds)[number]; publisher?: Publisher }[] = [];
  const results: FeedFetchResult[] = [];

  for (const d of due) {
    const feed = d.feed;
    const result = await fetchFeed(feed, publisherById.get(feed.sourceId), fetcher, {
      env,
      state: { etag: states[feed.id]?.etag ?? null, lastModified: states[feed.id]?.lastModified ?? null },
      now: () => nowFn().getTime(),
      respectRobots: opts.respectRobots,
    });
    results.push(result);
    if (ext.saveFeedResult) await ext.saveFeedResult(feed.id, result);
    if (result.status === "ok") {
      // Archive the raw feed payload by SHA-256 in private R2 before parsing results enter the pipeline (PRJ-6089).
      let rawHash: string | null = null;
      if (opts.archiveBucket && typeof result.rawBody === "string") {
        try {
          const archived = await archiveRawPayload({
            store: opts.store,
            bucket: opts.archiveBucket,
            feedId: feed.id,
            sourceId: feed.sourceId,
            body: result.rawBody,
            contentType: result.rawContentType ?? null,
            fetchedAt: result.fetchedAt,
            now: nowFn(),
            retentionDays: archiveRetentionDays(env),
          });
          rawHash = archived.record.contentHash;
        } catch (err) {
          // Archive failure must not block ingestion.
          console.error(JSON.stringify({ event: "raw_archive_error", feedId: feed.id, errorName: (err as Error)?.name ?? "Error" }));
        }
      }
      for (const item of result.items) items.push({ item: rawHash ? { ...item, rawHash } : item, feed, publisher: publisherById.get(feed.sourceId) });
    }
  }
  // Disabled/not-due feeds are not polled; skipped keyless feeds counted from results.
  const pipeline = items.length
    ? runPipeline(items, { now: nowFn(), publishers: registry.publishers, feeds: registry.feeds })
    : { stories: [], clusters: [], duplicateGroups: [], normalizationRejected: 0 };
  let newClusters: StoryCluster[] = [];
  if (pipeline.stories.length || pipeline.clusters.length) {
    if (opts.onNewClusters) {
      const existingIds = new Set((await opts.store.listClusters()).map((c) => c.id));
      newClusters = pipeline.clusters.filter((c) => !existingIds.has(c.id));
    }
    await opts.store.upsertStoriesAndClusters(pipeline.stories, pipeline.clusters);
    // Link each parsed article to the raw payload hash it was derived from (traceability for audit/replay).
    for (const s of pipeline.stories) {
      if (s.rawHash) await opts.store.linkRawArchive(s.rawHash, s.id);
    }
    if (opts.onNewClusters && newClusters.length > 0) {
      try {
        await opts.onNewClusters(newClusters, pipeline.stories);
      } catch (err) {
        console.error(JSON.stringify({ event: "ingest_event_dispatch_error", errorName: (err as Error)?.name ?? "Error" }));
      }
    }
  }
  const finishedAt = nowFn().toISOString();
  const summary: IngestionRunSummary = {
    runId: `run_${started.getTime().toString(36)}`,
    startedAt,
    finishedAt,
    feedsAttempted: due.length,
    feedsOk: results.filter((r) => r.status === "ok").length,
    feedsNotModified: results.filter((r) => r.status === "not_modified").length,
    feedsError: results.filter((r) => r.status === "error").length,
    feedsSkipped: results.filter((r) => !["ok", "not_modified", "error"].includes(r.status)).length,
    rawItems: items.length,
    stories: pipeline.stories.length,
    clusters: pipeline.clusters.length,
    errors: results.filter((r) => r.status === "error").map((r) => ({ feedId: r.feedId, errorClass: r.errorClass, errorMessage: r.errorMessage })),
  };
  if (ext.saveIngestionRun) await ext.saveIngestionRun(summary);
  return summary;
}
