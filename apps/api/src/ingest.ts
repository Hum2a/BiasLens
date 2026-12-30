import { SOURCE_REGISTRY_SEED, createDeadLetterRecord, assessFeedLifecycle, DEFAULT_FEED_AUTO_DISABLE_FAILURES, type FeedItem, type Publisher, type SourceRegistry, type Story, type StoryCluster } from "@biaslens/shared";
import { SafeFetcher, fetchFeed, resolveAdaptiveCadencePolicy, selectDueFeeds, type FeedFetchResult, type FeedSyncState, type HostResolver } from "@biaslens/ingestion";
import { EVENT_MATCH, runPipeline, type Scorer } from "@biaslens/core";
import { tryCandidate, type RolloutCandidate } from "./model-rollout";
import type { Store } from "./store";
import { archiveRawPayload, archiveRetentionDays, type RawArchiveBucket } from "./archive";

export interface IngestionStoreExtensions {
  getFeedStates?(): Promise<Record<string, FeedSyncState>>;
  saveFeedResult?(feedId: string, result: FeedFetchResult): Promise<void>;
  saveIngestionRun?(run: IngestionRunSummary): Promise<void>;
  linkRawArchives?(links: { contentHash: string; articleId: string }[]): Promise<void>;
  listStoriesInRecentGroups?(sinceIso: string): Promise<Story[]>;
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
  /** Items left out because processing them failed. */
  itemsFailed?: number;
  /** Stories published with old or missing scores because scoring failed (PRJ-6080). */
  scoresStale?: number;
  stories: number;
  clusters: number;
  errors: { feedId: string; errorClass?: string; errorMessage?: string }[];
  /** Dead-letter records written/updated by this run (PRJ-5604). */
  dlqWritten?: number;
  /** Feed alerts emitted this run (stale/auto-disabled, PRJ-5601). */
  alerts?: { feedId: string; code: string; severity: string; message: string }[];
  autoDisabledFeedIds?: string[];
  /** Why a model on trial was stopped in this run (PRJ-5715). */
  modelStopped?: string;
}

export interface RunIngestionOptions {
  store: Store;
  registry?: SourceRegistry;
  env?: Record<string, string | undefined>;
  now?: () => Date;
  fetcher?: SafeFetcher;
  forceAll?: boolean;
  maxFeeds?: number;
  /** Restrict this run to specific feed ids (used by DLQ replay, PRJ-5604). */
  feedIds?: string[];
  /** Replaces the word-list scorer. */
  scorer?: Scorer;
  /** Replaces the versions that can be tried, for tests. */
  topicCandidates?: RolloutCandidate[];
  includeAutoDisabled?: boolean;
  respectRobots?: boolean;
  /** Called once per ingest cycle with clusters that did not exist before this run (PRJ-5906). */
  onNewClusters?: (clusters: StoryCluster[], stories: Story[]) => Promise<unknown>;
  /** Private R2-compatible bucket for the content-addressed raw payload archive (PRJ-6089). */
  archiveBucket?: RawArchiveBucket;
  /** Optional DNS resolver used by the default SafeFetcher (PRJ-5613). */
  resolveHost?: HostResolver;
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
  // Adaptive cadence + fair round-robin queue are on by default; env switches allow quick rollback (PRJ-5507, PRJ-5509).
  const adaptiveCadence = env.FEED_ADAPTIVE_CADENCE !== "false";
  const fairAcrossSources = env.FEED_FAIR_QUEUE !== "false";
  const adaptivePolicy = resolveAdaptiveCadencePolicy(env);
  const maxPerSourceRaw = Number(env.FEED_MAX_FEEDS_PER_SOURCE ?? "");
  const maxPerSource = Number.isFinite(maxPerSourceRaw) && maxPerSourceRaw >= 1 ? Math.floor(maxPerSourceRaw) : undefined;
  let dueAll = selectDueFeeds(registry, states, started, {
    maxFeeds: opts.feedIds?.length ? 1000 : opts.maxFeeds ?? 50,
    forceAll: opts.forceAll,
    includeAutoDisabled: opts.includeAutoDisabled,
    adaptiveCadence,
    adaptivePolicy,
    fairAcrossSources,
    ...(maxPerSource !== undefined ? { maxPerSource } : {}),
  });
  if (opts.feedIds?.length) {
    const wanted = new Set(opts.feedIds);
    dueAll = dueAll.filter((d) => wanted.has(d.feed.id));
  }
  // Quarantined sources are skipped until released by admin (PRJ-6213).
  const due = quarantinedSources.size ? dueAll.filter((d) => !quarantinedSources.has(d.feed.sourceId)) : dueAll;
  const fetcher = opts.fetcher ?? new SafeFetcher({ timeoutMs: 12_000, retries: 1, perHostMinIntervalMs: 1500, resolveHost: opts.resolveHost });
  const publisherById = new Map(registry.publishers.map((p) => [p.id, p]));
  const items: { item: FeedItem; feed: (typeof registry.feeds)[number]; publisher?: Publisher }[] = [];
  const results: FeedFetchResult[] = [];
  let dlqWritten = 0;
  const alerts: { feedId: string; code: string; severity: string; message: string }[] = [];
  const autoDisabledFeedIds: string[] = [];
  const autoDisableRaw = Number(env.FEED_AUTO_DISABLE_FAILURES ?? "");
  const autoDisableFailures = Number.isFinite(autoDisableRaw) && autoDisableRaw >= 1 ? Math.floor(autoDisableRaw) : DEFAULT_FEED_AUTO_DISABLE_FAILURES;
  const staleRaw = Number(env.FEED_STALE_ALERT_HOURS ?? "");
  const staleAlertHours = Number.isFinite(staleRaw) && staleRaw >= 1 ? staleRaw : undefined;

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
    const prevState = states[feed.id];
    const newFailures = result.status === "error" ? (prevState?.consecutiveFailures ?? 0) + 1 : 0;
    let autoDisabledAt = prevState?.autoDisabledAt ?? null;
    let autoDisabledReason = prevState?.autoDisabledReason ?? null;
    if (result.status === "error" && newFailures >= autoDisableFailures && !prevState?.autoDisabledAt) {
      autoDisabledAt = result.fetchedAt;
      autoDisabledReason = `${newFailures} consecutive failures (${result.errorClass ?? "Error"}: ${(result.errorMessage ?? "").slice(0, 160)})`;
      if (opts.store.markFeedAutoDisabled) await opts.store.markFeedAutoDisabled(feed.id, autoDisabledAt, autoDisabledReason);
      autoDisabledFeedIds.push(feed.id);
    }
    const assessment = assessFeedLifecycle(
      feed,
      {
        lastSuccessAt: result.status === "ok" || result.status === "not_modified" ? result.fetchedAt : prevState?.lastSuccessAt ?? null,
        lastErrorAt: result.status === "error" ? result.fetchedAt : prevState?.lastErrorAt ?? null,
        lastErrorClass: result.status === "error" ? result.errorClass ?? "Error" : prevState?.lastErrorClass ?? null,
        consecutiveFailures: newFailures,
        autoDisabledAt,
        autoDisabledReason,
      },
      nowFn(),
      { autoDisableFailures, staleAlertHours },
    );
    for (const a of assessment.alerts) alerts.push({ feedId: feed.id, code: a.code, severity: a.severity, message: a.message });
    if (result.status === "error") {
      // Dead-letter failed feed fetches for replay/discard (PRJ-5604); repeated identical failures coalesce into attempts.
      const existing = (await opts.store.listDeadLetters({ feedId: feed.id, status: "pending", limit: 100 })).find(
        (r) => r.kind === "feed_error" && r.errorClass === (result.errorClass ?? "Error") && r.errorMessage === (result.errorMessage ?? "Unknown ingestion failure").slice(0, 500),
      );
      if (existing) {
        await opts.store.updateDeadLetter({ ...existing, attempts: existing.attempts + 1, lastFailedAt: result.fetchedAt });
      } else {
        await opts.store.saveDeadLetter(createDeadLetterRecord({
          feedId: feed.id,
          sourceId: feed.sourceId,
          kind: "feed_error",
          errorClass: result.errorClass,
          errorMessage: result.errorMessage,
          at: result.fetchedAt,
        }));
      }
      dlqWritten++;
    }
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
  // New stories are matched against stored ones too, so a report that arrives hours later joins the right event (PRJ-6079).
  const recent = items.length ? await ext.listStoriesInRecentGroups?.(new Date(nowFn().getTime() - EVENT_MATCH.windowHours * 3600_000).toISOString()) : undefined;
  const trial = items.length ? await tryCandidate({ store: opts.store, items, knownUrls: new Set((recent ?? []).map((s) => s.canonicalUrl)), runId: `run_${started.getTime().toString(36)}`, now: nowFn(), candidates: opts.topicCandidates }) : null;
  const pipeline = items.length
    ? runPipeline(items, { recent, topicsFor: trial?.topicsFor, scorer: opts.scorer, now: nowFn(), publishers: registry.publishers, feeds: registry.feeds })
    : { stories: [], clusters: [], duplicateGroups: [], normalizationRejected: 0, failed: [], scoresStale: 0 };
  // One record per feed and error, so a feed full of bad items cannot flood the queue.
  const failures = new Map(pipeline.failed.map((f) => [`${f.feedId}|${f.errorClass}|${f.errorMessage}`, f]));
  for (const f of failures.values()) {
    const known = (await opts.store.listDeadLetters({ feedId: f.feedId, status: "pending", limit: 100 })).find((r) => r.kind === "item_rejected" && r.errorClass === f.errorClass && r.errorMessage === f.errorMessage);
    if (known) await opts.store.updateDeadLetter({ ...known, attempts: known.attempts + 1, lastFailedAt: startedAt });
    else await opts.store.saveDeadLetter(createDeadLetterRecord({ feedId: f.feedId, sourceId: f.sourceId, kind: "item_rejected", errorClass: f.errorClass, errorMessage: f.errorMessage, itemUrl: f.url, at: startedAt }));
    dlqWritten++;
  }
  let newClusters: StoryCluster[] = [];
  if (pipeline.stories.length || pipeline.clusters.length) {
    if (opts.onNewClusters) {
      const existingIds = new Set((await opts.store.listClusters()).map((c) => c.id));
      newClusters = pipeline.clusters.filter((c) => !existingIds.has(c.id));
    }
    await opts.store.upsertStoriesAndClusters(pipeline.stories, pipeline.clusters);
    // Link each parsed article to the raw payload hash it was derived from (traceability for audit/replay).
    const rawLinks = pipeline.stories.filter((s) => Boolean(s.rawHash)).map((s) => ({ contentHash: s.rawHash!, articleId: s.id }));
    if (rawLinks.length) {
      if (ext.linkRawArchives) await ext.linkRawArchives(rawLinks);
      else for (const l of rawLinks) await opts.store.linkRawArchive(l.contentHash, l.articleId);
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
    itemsFailed: pipeline.failed.length,
    scoresStale: pipeline.scoresStale,
    stories: pipeline.stories.length,
    clusters: pipeline.clusters.length,
    errors: results.filter((r) => r.status === "error").map((r) => ({ feedId: r.feedId, errorClass: r.errorClass, errorMessage: r.errorMessage })),
    dlqWritten,
    alerts,
    autoDisabledFeedIds,
    ...(trial?.stopped ? { modelStopped: trial.stopped } : {}),
  };
  if (ext.saveIngestionRun) await ext.saveIngestionRun(summary);
  return summary;
}
