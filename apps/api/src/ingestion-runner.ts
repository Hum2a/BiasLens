/**
 * Budgeted ingestion run: Neon working store + lean D1 read model + free-tier gate.
 *
 * 1. Check the D1 usage ledger against budgets; skip (and alert) if over budget.
 * 2. Open Neon (via Hyperdrive), make sure the schema exists, seed it from D1 once.
 * 3. Run ingestion against a store that keeps feed state, fetch attempts, run logs and raw-archive links in Neon.
 * 4. Stabilise cluster ids against Neon history, then write only NEW or CHANGED stories/clusters to D1.
 * 5. Retention sweep (Neon + D1 logs), record usage in the ledger, close Neon so it can suspend.
 */
import type { RankingRun } from "./ranking-snapshot";
import { SOURCE_REGISTRY_SEED, type SourceRegistry, type Story, type StoryCluster } from "@biaslens/shared";
import type { FeedFetchResult, FeedSyncState, HostResolver, SafeFetcher } from "@biaslens/ingestion";
import { filterStoriesByInterest, resolveInterestFilterOptions, type InterestFilterStats, type Scorer } from "@biaslens/core";
import { D1Store, type D1Like } from "./d1";
import { runIngestion, type IngestionRunSummary } from "./ingest";
import type { RawArchiveBucket } from "./archive";
import { WebhookService } from "./webhooks";
import { loadKillSwitches } from "./service";
import { NeonWorkingStore, type HyperdriveLike } from "./neon";
import { addLedgerUsage, evaluateGate, meterD1, recordAlert, resolveBudgets, unmetered, type D1Meter } from "./usage-gate";
import { syncSearchIndex, type SearchIndexSync } from "./search-index";

export interface IngestionEnv extends Record<string, unknown> {
  DB?: D1Like;
  SEARCH_DB?: D1Like;
  RAW?: unknown;
  HYPERDRIVE?: HyperdriveLike;
  NEON_DATABASE_URL?: string;
}

export interface BudgetedRunResult {
  searchIndex?: SearchIndexSync;
  status: "ok" | "skipped_budget" | "skipped_running" | "error" | "disabled";
  runId?: string;
  reasons?: string[];
  summary?: IngestionRunSummary;
  d1RowsRead: number;
  d1RowsWritten: number;
  neonActiveMs: number;
  neonQueries?: number;
  interestFilter?: InterestFilterStats;
  stories?: { incoming: number; new: number; changed: number; unchanged: number; writtenToD1: number };
  clusters?: { incoming: number; writtenToD1: number; remapped: number };
  retention?: Record<string, unknown>;
  error?: string;
}

const NEON_CU = 0.25;
/** Neon keeps the compute active for the scale-to-zero idle window (5 min on Free) after the last query. */
const NEON_SUSPEND_TAIL_MS = 5 * 60_000;

function days(env: Record<string, string | undefined>, key: string, fallback: number): number {
  const n = Number(env[key] ?? "");
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : fallback;
}

const storyRetentionDays = (env: Record<string, string | undefined>) => days(env, "READ_MODEL_RETENTION_DAYS", 30);
const storyRetentionCut = (env: Record<string, string | undefined>, now: Date) => new Date(now.getTime() - storyRetentionDays(env) * 86_400_000).toISOString();

function storyFingerprint(s: { contentHash?: string | null; title: string; excerpt?: string | null; clusterId?: string | null; duplicateOf?: string | null; lifecycle?: string | null; updatedAt?: string | null; scores?: Story["scores"] | null }): string {
  return JSON.stringify([s.contentHash ?? null, s.title, s.excerpt ?? null, s.clusterId ?? null, s.duplicateOf ?? null, s.lifecycle ?? null, s.updatedAt ?? null, s.scores?.rubricVersion ?? null, s.scores?.stale?.since ?? null, s.scores?.risk.score ?? null]);
}

/** More bad records than this and the update is refused. A few are normal feed noise; many mean something broke. */
const MAX_BAD_SHARE = 0.05;

/** Checks an update before readers see it (PRJ-6082). Returns why it must not be published, or null. */
export function editionProblem(stories: Story[], clusters: StoryCluster[]): string | null {
  const badScore = (scores: object | null | undefined) => Object.values(scores ?? {}).some((v) => typeof v === "number" && !Number.isFinite(v));
  const badStories = stories.filter((s) => !s.title?.trim() || !/^https?:\/\//i.test(s.url) || badScore(s.scores)).length;
  const badClusters = clusters.filter((c) => !c.representativeHeadline?.trim() || !c.articleIds.length || badScore(c.scores)).length;
  if (badStories > stories.length * MAX_BAD_SHARE) return `${badStories} of ${stories.length} stories have no headline, no link or a broken score`;
  if (badClusters > clusters.length * MAX_BAD_SHARE) return `${badClusters} of ${clusters.length} clusters have no headline, no stories or a broken score`;
  return null;
}

/** Store view used by ingestion: D1 for the read model, Neon for ingestion-side state and logs. */
export class IngestionStore extends D1Store {
  captured: { stories: Story[]; clusters: StoryCluster[] } | null = null;
  private neonFeedStates: Record<string, FeedSyncState> | null = null;
  /** What to send next time so a feed can answer "not modified". Kept back until this run's stories are published. */
  private validators: { feedId: string; etag: string | null; lastModified: string | null }[] = [];

  constructor(db: D1Like, registry: SourceRegistry, private neon: NeonWorkingStore | null, private r2Counter: { ops: number }) {
    super(db, registry);
  }

  override async getFeedStates(): Promise<Record<string, FeedSyncState>> {
    // A feed added to the registry needs its row before its first result is saved, or source health calls it "pending".
    await this.ensureRegistryRows();
    if (!this.neon) return super.getFeedStates();
    this.neonFeedStates = await this.neon.getFeedStates();
    return this.neonFeedStates;
  }

  override async saveFeedResult(feedId: string, result: FeedFetchResult): Promise<void> {
    if (result.status === "ok") {
      this.validators.push({ feedId, etag: result.etag ?? null, lastModified: result.lastModified ?? null });
      result = { ...result, etag: null, lastModified: null };
    }
    if (!this.neon) return super.saveFeedResult(feedId, result);
    const prev = this.neonFeedStates?.[feedId];
    await this.neon.saveFeedResult(feedId, result, prev);
    // Mirror feed-state changes to D1 (source health reads D1) but never write fetch_attempts rows to D1.
    if (result.status === "ok" || result.status === "not_modified") await this.mirrorFeedSuccess(feedId, result);
    else if (result.status === "error" || result.status === "robots_disallowed") await this.mirrorFeedError(feedId, result);
  }

  /**
   * Marks this run's feeds as read. If a run fails or is killed before this, the feeds are fetched in full next time, so
   * its stories are not lost (PRJ-6068). Feeds in `except` lost stories to the per-run limit, so they are fetched in full too.
   */
  async markFeedsRead(except: string[] = []): Promise<void> {
    const read = this.validators.filter((v) => !except.includes(v.feedId));
    if (!read.length) return;
    if (this.neon) await this.neon.saveFeedValidators(read);
    await this.saveFeedValidators(read);
  }

  override async saveIngestionRun(run: IngestionRunSummary): Promise<void> {
    if (this.neon) await this.neon.saveIngestionRun(run);
    // The site reads runs from D1. One row per update keeps the activity page and pipeline health current.
    await super.saveIngestionRun(run);
  }

  override async linkRawArchives(links: { contentHash: string; articleId: string }[]): Promise<void> {
    if (this.neon) await this.neon.linkRawArchives(links);
    else await super.linkRawArchives(links);
  }

  override async linkRawArchive(contentHash: string, articleId: string): Promise<void> {
    await this.linkRawArchives([{ contentHash, articleId }]);
  }

  override async getRawArchive(contentHash: string) {
    this.r2Counter.ops++;
    return super.getRawArchive(contentHash);
  }

  override async saveRawArchive(rec: Parameters<D1Store["saveRawArchive"]>[0]) {
    this.r2Counter.ops++;
    if (this.neon) await this.neon.saveRawArchive(rec);
    return super.saveRawArchive(rec);
  }

  /** Capture pipeline output; the runner writes only new/changed rows to D1 afterwards. */
  override async upsertStoriesAndClusters(stories: Story[], clusters: StoryCluster[]): Promise<void> {
    this.captured = { stories, clusters };
  }
}

export async function runBudgetedIngestion(opts: {
  env: IngestionEnv;
  trigger: "cron" | "admin" | "dlq";
  registry?: SourceRegistry;
  resolveHost?: HostResolver;
  fetcher?: SafeFetcher;
  forceAll?: boolean;
  maxFeeds?: number;
  feedIds?: string[];
  scorer?: Scorer;
  now?: () => Date;
  /** Ranks and saves every preset once the stories are stored (PRJ-6081). Gets the metered database. */
  publishRankings?: (db: D1Like) => Promise<RankingRun[]>;
}): Promise<BudgetedRunResult> {
  const env = opts.env;
  const envVars = env as Record<string, string | undefined>;
  const nowFn = opts.now ?? (() => new Date());
  const startedAt = nowFn();
  const runId = `run_${startedAt.getTime().toString(36)}`;
  if (!env.DB) return { status: "error", error: "DB binding missing", d1RowsRead: 0, d1RowsWritten: 0, neonActiveMs: 0 };
  const meter: D1Meter = { rowsRead: 0, rowsWritten: 0 };
  // The caller counts its own queries. This run counts itself, so it must not go through the caller's meter as well.
  const db = meterD1(unmetered(env.DB), meter);
  const day = startedAt.toISOString().slice(0, 10);
  const budgets = resolveBudgets(envVars);

  const gate = await evaluateGate(db, envVars, startedAt, { bypassCache: true });
  if (!gate.allowed) {
    await recordAlert(db, "ingestion_skipped_budget", { runId, trigger: opts.trigger, reasons: gate.reasons });
    await addLedgerUsage(db, day, { skippedRuns: 1, d1RowsRead: meter.rowsRead, d1RowsWritten: meter.rowsWritten });
    console.log(JSON.stringify({ event: "ingestion_skipped_budget", runId, reasons: gate.reasons }));
    return { status: "skipped_budget", runId, reasons: gate.reasons, d1RowsRead: meter.rowsRead, d1RowsWritten: meter.rowsWritten, neonActiveMs: 0 };
  }

  // Written first, because a run that Cloudflare kills cannot record anything afterwards.
  const cutOff = await db
    .prepare(`UPDATE usage_runs SET status = 'killed' WHERE status = 'running' AND started_at < ? RETURNING run_id`)
    .bind(new Date(startedAt.getTime() - 20 * 60_000).toISOString())
    .all<{ run_id: string }>();
  for (const r of cutOff.results) await recordAlert(db, "ingestion_run_killed", { runId: r.run_id });
  // Two updates at once would each group the same new stories, so only one may run. D1 runs statements one at a time, which makes this check safe (PRJ-6047).
  const mine = await db
    .prepare(`INSERT INTO usage_runs (run_id, started_at, trigger, status) SELECT ?,?,?,'running' WHERE NOT EXISTS (SELECT 1 FROM usage_runs WHERE status = 'running') RETURNING run_id`)
    .bind(runId, startedAt.toISOString(), opts.trigger)
    .all<{ run_id: string }>();
  if (!mine.results.length) {
    await addLedgerUsage(db, day, { skippedRuns: 1, d1RowsRead: meter.rowsRead, d1RowsWritten: meter.rowsWritten });
    console.log(JSON.stringify({ event: "ingestion_skipped_running", runId, trigger: opts.trigger }));
    return { status: "skipped_running", runId, reasons: ["Another update is running"], d1RowsRead: meter.rowsRead, d1RowsWritten: meter.rowsWritten, neonActiveMs: 0 };
  }

  const registry = opts.registry ?? SOURCE_REGISTRY_SEED;
  const conn = env.HYPERDRIVE?.connectionString ?? env.NEON_DATABASE_URL;
  let neon: NeonWorkingStore | null = null;
  let neonStart = 0;
  const r2Counter = { ops: 0 };
  const result: BudgetedRunResult = { status: "ok", runId, d1RowsRead: 0, d1RowsWritten: 0, neonActiveMs: 0 };
  try {
    if (conn) {
      neonStart = Date.now();
      neon = await NeonWorkingStore.connect(conn);
      await neon.ensureSchema();
    } else {
      console.log(JSON.stringify({ event: "neon_not_configured", note: "falling back to D1-only ingestion with change detection" }));
    }
    const d1 = new D1Store(db, registry);
    if (neon && (await neon.getMeta("seeded_from_d1_at")) === null) {
      const [stories, clusters, states] = await Promise.all([d1.listStories(), d1.listClusters(), d1.getFeedStates()]);
      await neon.seedFromD1(stories, clusters, states);
      // Existing D1 raw-archive metadata is mirrored so retention on Neon sees it.
      await neon.saveRawArchives(await d1.listRawArchive());
    }

    const store = new IngestionStore(db, registry, neon, r2Counter);
    const webhooks = new WebhookService({ store: d1, registry, env: envVars, resolveHost: opts.resolveHost });
    const summary = await runIngestion({
      store,
      registry,
      env: envVars,
      now: nowFn,
      fetcher: opts.fetcher,
      resolveHost: opts.resolveHost,
      forceAll: opts.forceAll ?? false,
      maxFeeds: opts.maxFeeds,
      feedIds: opts.feedIds,
      scorer: opts.scorer,
      archiveBucket: env.RAW ? (env.RAW as RawArchiveBucket) : undefined,
    });
    result.summary = summary;
    if (summary.modelStopped) await recordAlert(db, "model_rolled_back", { runId, reason: summary.modelStopped });
    if (summary.scoresStale) await recordAlert(db, "scoring_failed", { runId, stories: summary.scoresStale });

    const captured = store.captured ?? { stories: [], clusters: [] };
    const interestOpts = resolveInterestFilterOptions(envVars);
    const existing = await d1.storyFingerprints();
    const storedUrls = new Set(existing.map((r) => `${r.sourceId}\0${r.canonicalUrl}`));
    const filtered = filterStoriesByInterest(captured.stories, captured.clusters, interestOpts, {
      isStored: (s) => storedUrls.has(`${s.sourceId}\0${s.canonicalUrl}`),
      oldestIso: storyRetentionCut(envVars, nowFn()),
    });
    result.interestFilter = filtered.stats;
    if (filtered.stats.dropped > 0) {
      console.log(JSON.stringify({ event: "interest_filter", runId, ...filtered.stats }));
    }
    const stats = await syncChangedToD1({ d1, neon, existing, incoming: { stories: filtered.stories, clusters: filtered.clusters }, meter, budgets, day, db, envVars, runId, now: nowFn });
    // Stories over the write limit are fetched again too.
    if (!stats.stories.capped) await store.markFeedsRead(filtered.cappedFeedIds);
    result.stories = stats.stories;
    result.clusters = stats.clusters;

    // Webhooks: new clusters for every subscription, older ones that changed for breaking alerts only.
    if (stats.clustersForD1.length) {
      try {
        const newClusters = stats.clustersForD1.filter((c) => stats.newClusterIds.has(c.id));
        await webhooks.dispatchNewClusters(newClusters, stats.storiesForD1, nowFn(), stats.clustersForD1.filter((c) => !stats.newClusterIds.has(c.id)));
      } catch (err) {
        console.error(JSON.stringify({ event: "ingest_event_dispatch_error", errorName: (err as Error)?.name ?? "Error" }));
      }
    }
    await webhooks.processDue();

    // Retention sweep.
    result.retention = await retentionSweep({ d1, neon, env: envVars, now: nowFn(), bucket: env.RAW as RawArchiveBucket | undefined, r2Counter });

    // After the retention sweep, so removed stories leave the index too. If it fails, the next update catches up.
    if (env.SEARCH_DB) {
      try {
        result.searchIndex = await syncSearchIndex({ main: db, index: meterD1(unmetered(env.SEARCH_DB), meter), sourceName: (id) => registry.publishers.find((p) => p.id === id)?.name ?? id });
      } catch (err) {
        console.error(JSON.stringify({ event: "search_index_sync_error", errorMessage: String((err as Error)?.message ?? err).slice(0, 300) }));
      }
    }

    // Rank the stories now, after the last change to them, so the first reader does not wait. If it fails, the first request for each preset does it.
    if (opts.publishRankings) {
      try {
        const runs = await opts.publishRankings(db);
        console.log(JSON.stringify({ event: "rankings_published", presets: runs.length, candidates: runs[0]?.candidates ?? 0, slowestMs: Math.max(0, ...runs.map((r) => r.durationMs)) }));
      } catch (err) {
        console.error(JSON.stringify({ event: "rankings_publish_error", errorName: (err as Error)?.name ?? "Error" }));
      }
    }

    if (neon) await neon.saveIngestionRun(summary, { d1Sync: { stories: stats.stories, clusters: stats.clusters } });
  } catch (err) {
    result.status = "error";
    result.error = String((err as Error)?.message ?? err).slice(0, 500);
    console.error(JSON.stringify({ event: "ingestion_error", runId, errorName: (err as Error)?.name ?? "Error", errorMessage: result.error }));
  } finally {
    if (neon) await neon.close();
  }
  const neonActiveMs = neon ? Date.now() - neonStart : 0;
  result.neonActiveMs = neonActiveMs;
  result.neonQueries = neon?.queries;
  const finishedAt = nowFn().toISOString();
  // Ledger: include the ledger writes themselves (small constant).
  await db
    .prepare(
      `INSERT INTO usage_runs (run_id, started_at, finished_at, trigger, status, d1_rows_read, d1_rows_written, neon_active_ms, stories_new, stories_changed, stories_unchanged, detail_json)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(run_id) DO UPDATE SET finished_at = excluded.finished_at, status = excluded.status, d1_rows_read = excluded.d1_rows_read, d1_rows_written = excluded.d1_rows_written, neon_active_ms = excluded.neon_active_ms,
         stories_new = excluded.stories_new, stories_changed = excluded.stories_changed, stories_unchanged = excluded.stories_unchanged, detail_json = excluded.detail_json`,
    )
    .bind(runId, startedAt.toISOString(), finishedAt, opts.trigger, result.status, meter.rowsRead, meter.rowsWritten, neonActiveMs, result.stories?.new ?? 0, result.stories?.changed ?? 0, result.stories?.unchanged ?? 0, JSON.stringify({ interestFilter: result.interestFilter, stories: result.stories, clusters: result.clusters, retention: result.retention, searchIndex: result.searchIndex, summary: result.summary ? { feedsAttempted: result.summary.feedsAttempted, feedsOk: result.summary.feedsOk, rawItems: result.summary.rawItems, stories: result.summary.stories, clusters: result.summary.clusters } : null, neonQueries: neon?.queries ?? 0, error: result.error ?? null }))
    .run();
  await addLedgerUsage(db, day, {
    d1RowsRead: meter.rowsRead,
    d1RowsWritten: meter.rowsWritten + 1,
    neonActiveMs,
    neonCuMs: neon ? (neonActiveMs + NEON_SUSPEND_TAIL_MS) * NEON_CU : 0,
    r2Ops: r2Counter.ops,
    ingestionRuns: 1,
  });
  result.d1RowsRead = meter.rowsRead;
  result.d1RowsWritten = meter.rowsWritten;
  console.log(JSON.stringify({ event: "ingestion_run", ...result }));
  return result;
}

async function syncChangedToD1(args: {
  d1: D1Store;
  neon: NeonWorkingStore | null;
  incoming: { stories: Story[]; clusters: StoryCluster[] };
  existing: Awaited<ReturnType<D1Store["storyFingerprints"]>>;
  meter: D1Meter;
  budgets: ReturnType<typeof resolveBudgets>;
  day: string;
  db: D1Like;
  envVars: Record<string, string | undefined>;
  runId: string;
  now: () => Date;
}) {
  const { d1, neon, incoming, existing } = args;
  const byId = new Map(existing.map((r) => [r.id, r]));
  const bySourceUrl = new Map(existing.map((r) => [`${r.sourceId}\0${r.canonicalUrl}`, r]));

  // Neon history: stable ids and cluster assignment across runs.
  const neonIndex = neon ? await neon.storyIndex() : existing.map((r) => ({ id: r.id, sourceId: r.sourceId, canonicalUrl: r.canonicalUrl, clusterId: r.clusterId }));
  const neonBySourceUrl = new Map(neonIndex.map((r) => [`${r.sourceId}\0${r.canonicalUrl}`, r]));
  const neonIdToCluster = new Map(neonIndex.map((r) => [r.id, r.clusterId]));

  // 1. Remap incoming story ids to known ids by (source, canonical url).
  const idRemap = new Map<string, string>();
  for (const s of incoming.stories) {
    const known = neonBySourceUrl.get(`${s.sourceId}\0${s.canonicalUrl}`) ?? bySourceUrl.get(`${s.sourceId}\0${s.canonicalUrl}`);
    if (known && known.id !== s.id) idRemap.set(s.id, known.id);
  }
  const rid = (id: string) => idRemap.get(id) ?? id;

  // 2. Stabilise cluster ids: if any member already belongs to a stored cluster, reuse that cluster id.
  const clusterRemap = new Map<string, string>();
  const clusterMembers = new Map<string, string[]>();
  for (const c of incoming.clusters) clusterMembers.set(c.id, c.articleIds.map(rid));
  for (const c of incoming.clusters) {
    const votes = new Map<string, number>();
    for (const aid of clusterMembers.get(c.id) ?? []) {
      // D1 first: an admin's merge or split is made there, and Neon does not hear of it.
      const prev = byId.get(aid)?.clusterId ?? neonIdToCluster.get(aid) ?? null;
      if (prev) votes.set(prev, (votes.get(prev) ?? 0) + 1);
    }
    if (!votes.size) continue;
    const best = [...votes.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
    if (best !== c.id) clusterRemap.set(c.id, best);
  }
  // Two incoming clusters may map onto the same stored cluster: merge them.
  const mergedClusters = new Map<string, StoryCluster>();
  for (const c of incoming.clusters) {
    const id = clusterRemap.get(c.id) ?? c.id;
    const articleIds = (clusterMembers.get(c.id) ?? []).slice();
    const prev = mergedClusters.get(id);
    if (prev) {
      mergedClusters.set(id, { ...prev, articleIds: Array.from(new Set([...prev.articleIds, ...articleIds])) });
    } else {
      mergedClusters.set(id, { ...c, id, representativeArticleId: rid(c.representativeArticleId), articleIds });
    }
  }
  const storiesById = new Map<string, Story>();
  for (const s of incoming.stories) {
    const id = rid(s.id);
    if (storiesById.has(id)) continue;
    const clusterId = s.clusterId ? clusterRemap.get(s.clusterId) ?? s.clusterId : s.clusterId ?? null;
    const duplicateOf = s.duplicateOf ? rid(s.duplicateOf) : null;
    storiesById.set(id, { ...s, id, clusterId, duplicateOf: duplicateOf && duplicateOf !== id ? duplicateOf : null });
  }
  const stories = [...storiesById.values()];
  const clusters = [...mergedClusters.values()];

  // 3. Classify against D1.
  let nNew = 0, nChanged = 0, nUnchanged = 0;
  const toWrite: Story[] = [];
  /** The group's own scores come from its stories, so it is written again with them. */
  const rescored = new Set<string>();
  for (const s of stories) {
    const prev = byId.get(s.id);
    if (!prev) {
      nNew++;
      toWrite.push(s);
    } else if (prev.fingerprint !== storyFingerprint(s)) {
      nChanged++;
      toWrite.push(s);
      if (JSON.stringify(JSON.parse(prev.fingerprint).slice(-3)) !== JSON.stringify(JSON.parse(storyFingerprint(s)).slice(-3))) rescored.add(s.id);
    } else {
      nUnchanged++;
    }
  }
  const existingClusters = await d1.clusterFingerprints();
  const clustersToWrite = clusters.filter((c) => {
    const prev = existingClusters.get(c.id);
    if (!prev) return true;
    if (prev.representativeHeadline !== c.representativeHeadline || prev.representativeArticleId !== c.representativeArticleId || prev.lifecycle !== c.lifecycle) return true;
    return c.articleIds.some((a) => !prev.articleIds.has(a) || rescored.has(a));
  });
  const newClusterIds = new Set(clustersToWrite.filter((c) => !existingClusters.has(c.id)).map((c) => c.id));

  // 4. Per-run write cap: estimate ~9 D1 rows written per story (row + indexes + FTS + undo copy).
  const ledger = await evaluateGate(args.db, args.envVars, new Date());
  const remainingDay = Math.max(0, ledger.budgets.d1RowsWrittenPerDay - ledger.day.d1RowsWritten - args.meter.rowsWritten);
  const runCap = Math.min(ledger.budgets.d1RowsWrittenPerRun, remainingDay);
  const maxStories = Math.max(0, Math.floor(runCap / 9));
  let storiesForD1 = toWrite;
  let capped = false;
  if (toWrite.length > maxStories) {
    storiesForD1 = toWrite.slice(0, maxStories);
    capped = true;
  }
  const writtenIds = new Set(storiesForD1.map((s) => s.id));
  let clustersForD1 = clustersToWrite
    .map((c) => ({ ...c, articleIds: c.articleIds.filter((a) => writtenIds.has(a) || byId.has(a)) }))
    .filter((c) => c.articleIds.length > 0 && (writtenIds.has(c.representativeArticleId) || byId.has(c.representativeArticleId)));
  if (capped) {
    await recordAlert(args.db, "ingestion_write_cap", { storiesWanted: toWrite.length, storiesWritten: storiesForD1.length, runCap });
  }

  // 5. Neon keeps the full working copy/history.
  if (neon) {
    await neon.upsertStories(stories);
    await neon.upsertClusters(clusters);
  }
  // 6. D1 receives only new/changed rows, all at once. If this throws, readers keep the previous edition (PRJ-6082).
  if (storiesForD1.length || clustersForD1.length) {
    const problem = editionProblem(storiesForD1, clustersForD1);
    if (problem) {
      await recordAlert(args.db, "edition_refused", { runId: args.runId, problem });
      throw new Error(`Update not published: ${problem}`);
    }
    // An admin may have rolled back and stopped updates while this run was fetching.
    if (!(await loadKillSwitches(d1, args.envVars)).ingestionEnabled) throw new Error("Update not published: ingestion was switched off during the run");
    await d1.upsertStoriesAndClusters(storiesForD1, clustersForD1, { editionId: `ed_${args.runId}_${crypto.randomUUID().slice(0, 8)}`, createdAt: args.now().toISOString() });
  }
  return {
    stories: { incoming: stories.length, new: nNew, changed: nChanged, unchanged: nUnchanged, writtenToD1: storiesForD1.length, capped },
    clusters: { incoming: clusters.length, writtenToD1: clustersForD1.length, remapped: clusterRemap.size },
    newClusterIds,
    storiesForD1,
    clustersForD1,
  };
}

async function retentionSweep(args: { d1: D1Store; neon: NeonWorkingStore | null; env: Record<string, string | undefined>; now: Date; bucket?: RawArchiveBucket; r2Counter: { ops: number } }) {
  const logDays = days(args.env, "LOG_RETENTION_DAYS", 7);
  const out: Record<string, unknown> = {};
  const logCut = new Date(args.now.getTime() - logDays * 86_400_000).toISOString();
  const storyDays = storyRetentionDays(args.env);
  const storyCut = storyRetentionCut(args.env, args.now);
  out.d1 = await args.d1.pruneForRetention({ logCut, storyCut, nowIso: args.now.toISOString() });
  // Expired raw archive objects in R2 (metadata in D1).
  const expired = await args.d1.listExpiredRawArchive(args.now.toISOString());
  let purged = 0;
  for (const rec of expired.slice(0, 200)) {
    if (args.bucket) {
      try {
        await args.bucket.delete(rec.r2Key);
        args.r2Counter.ops++;
      } catch {
        /* metadata deletion still proceeds */
      }
    }
    await args.d1.deleteRawArchive(rec.contentHash);
    if (args.neon) await args.neon.deleteRawArchive(rec.contentHash);
    purged++;
  }
  (out.d1 as Record<string, unknown>).rawArchiveExpired = purged;
  if (args.neon) {
    out.neon = await args.neon.prune({ logRetentionDays: logDays, storyRetentionDays: Math.max(storyDays, 60), now: args.now });
    const bytes = await args.neon.databaseBytes();
    out.neonStorageBytes = bytes;
    const budget = resolveBudgets(args.env).neonStorageGb;
    if (bytes / 1e9 >= budget) {
      // Over storage budget: prune Neon history harder (keep 14 days).
      out.neonEmergency = await args.neon.prune({ logRetentionDays: 2, storyRetentionDays: 14, now: args.now });
    }
  }
  return out;
}
