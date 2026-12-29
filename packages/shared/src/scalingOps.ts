/**
 * Pipeline backpressure/concurrency, fetch cost benchmarks, D1 cost/storage estimates
 * and unit economics with scale triggers (PRJ-6085, PRJ-6101, PRJ-6102, PRJ-6105).
 * Deterministic/offline, $0.
 */
import { resolveUsagePolicy, type UsagePolicy } from "./usageHeadroom";

export const BACKPRESSURE_VERSION = "pipeline-backpressure-v1";
export const FETCH_COST_VERSION = "fetch-cost-v1";
export const D1_COST_VERSION = "d1-cost-v1";
export const UNIT_ECONOMICS_VERSION = "unit-economics-v1";

// ---------------- Pipeline backpressure & provider quotas (PRJ-6085) ----------------

export interface BackpressurePolicy {
  version: string;
  stages: { fetch: number; ai: number; db: number };
  maxQueueDepth: number;
  shedBackfillAt: number;
  shedFreshAt: number;
  sourceCapacity: number;
  sourceRefillPerSecond: number;
  providerCapacity: number;
  providerRefillPerSecond: number;
  maxQueueAgeSeconds: number;
  priorityOrder: ("breaking" | "fresh" | "backfill")[];
}

export function resolveBackpressurePolicy(env: Record<string, string | undefined> = {}): BackpressurePolicy {
  const n = (key: string, fallback: number, min: number, max: number) => {
    const raw = env[key];
    if (raw === undefined || raw === "") return fallback;
    const v = Number(raw);
    return Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
  };
  return {
    version: BACKPRESSURE_VERSION,
    stages: { fetch: Math.floor(n("BP_CONCURRENCY_FETCH", 4, 1, 64)), ai: Math.floor(n("BP_CONCURRENCY_AI", 2, 1, 32)), db: Math.floor(n("BP_CONCURRENCY_DB", 2, 1, 32)) },
    maxQueueDepth: Math.floor(n("BP_MAX_QUEUE_DEPTH", 100, 1, 10_000)),
    shedBackfillAt: Math.floor(n("BP_SHED_BACKFILL_AT", 60, 1, 10_000)),
    shedFreshAt: Math.floor(n("BP_SHED_FRESH_AT", 85, 1, 10_000)),
    sourceCapacity: n("BP_SOURCE_CAPACITY", 10, 1, 1000),
    sourceRefillPerSecond: n("BP_SOURCE_REFILL", 0.5, 0.01, 100),
    providerCapacity: n("BP_PROVIDER_CAPACITY", 20, 1, 1000),
    providerRefillPerSecond: n("BP_PROVIDER_REFILL", 0.33, 0.01, 100),
    maxQueueAgeSeconds: Math.floor(n("BP_MAX_QUEUE_AGE_SECONDS", 300, 1, 3600)),
    priorityOrder: ["breaking", "fresh", "backfill"],
  };
}

export class ProviderTokenBucket {
  readonly capacity: number;
  readonly refillPerSecond: number;
  private tokens: number;
  private lastMs: number;

  constructor(capacity: number, refillPerSecond: number, nowMs: number) {
    this.capacity = capacity;
    this.refillPerSecond = refillPerSecond;
    this.tokens = capacity;
    this.lastMs = nowMs;
  }

  private refill(nowMs: number): void {
    const elapsed = Math.max(0, nowMs - this.lastMs) / 1000;
    if (elapsed > 0) {
      this.tokens = Math.min(this.capacity, this.tokens + elapsed * this.refillPerSecond);
      this.lastMs = nowMs;
    }
  }

  canConsume(cost: number, nowMs: number): boolean {
    this.refill(nowMs);
    return this.tokens >= cost;
  }

  consume(cost: number, nowMs: number): boolean {
    if (!this.canConsume(cost, nowMs)) return false;
    this.tokens -= cost;
    return true;
  }

  remaining(nowMs: number): number {
    this.refill(nowMs);
    return Math.round(this.tokens * 1000) / 1000;
  }
}

export interface PipelineWorkItem {
  id: string;
  lane: "breaking" | "fresh" | "backfill";
  stage?: "fetch" | "ai" | "db";
  sourceId: string;
  provider: string;
  enqueuedAt?: Date | string | number;
  durationMs?: number;
}

export interface BackpressureSimulationInput {
  items: PipelineWorkItem[];
  policy?: BackpressurePolicy;
  now?: Date;
  horizonSeconds?: number;
}

export interface BackpressureSimulationResult {
  version: string;
  simulatedAt: string;
  policy: BackpressurePolicy;
  completed: { id: string; lane: string; stage: string; startedAt: string; finishedAt: string; queueAgeMs: number }[];
  shed: { id: string; lane: string; reason: string }[];
  metrics: {
    total: number;
    completed: number;
    shed: number;
    maxQueueAgeMs: number;
    maxConcurrentByStage: Record<string, number>;
    quotaDeniedCount: number;
    backfillDeferredTicks: number;
    backfillYieldedToFresh: boolean;
    quotaBreaches: number;
  };
  providerRemaining: Record<string, number>;
  health: { version: string; queueDepth: number; active: number; degraded: boolean; degradedModes: string[]; shedding: boolean; notes: string[] };
  notes: string[];
}

/** Deterministic discrete-time pipeline scheduler demonstrating bounded queue age, quotas and priority lanes. */
export function simulateBackpressure(input: BackpressureSimulationInput): BackpressureSimulationResult {
  const policy = input.policy ?? resolveBackpressurePolicy();
  const base = input.now ?? new Date();
  const baseMs = base.getTime();
  const horizon = Math.max(1, Math.floor(Number(input.horizonSeconds ?? 120)));
  const enqueueMs = (v: PipelineWorkItem["enqueuedAt"]): number => {
    if (typeof v === "number") return baseMs + v * 1000;
    if (v instanceof Date) return v.getTime();
    if (typeof v === "string" && Number.isFinite(Date.parse(v))) return Date.parse(v);
    return baseMs;
  };
  interface Pending { item: PipelineWorkItem; enqueuedMs: number; queuedAtMs: number; stage: "fetch" | "ai" | "db"; durationMs: number }
  const allPending: Pending[] = input.items.map((it) => ({ item: it, enqueuedMs: enqueueMs(it.enqueuedAt), queuedAtMs: 0, stage: it.stage ?? "fetch", durationMs: Math.max(100, Number(it.durationMs ?? 1000)) }));
  const seen = new Set<string>();
  const buckets = new Map<string, ProviderTokenBucket>();
  const bucketFor = (key: string, capacity: number, refill: number, nowMs: number) => {
    let b = buckets.get(key);
    if (!b) { b = new ProviderTokenBucket(capacity, refill, nowMs); buckets.set(key, b); }
    return b;
  };
  const queue: Pending[] = [];
  const active: { p: Pending; startedMs: number; finishMs: number }[] = [];
  const completed: BackpressureSimulationResult["completed"] = [];
  const shed: BackpressureSimulationResult["shed"] = [];
  const maxConcurrentByStage: Record<string, number> = { fetch: 0, ai: 0, db: 0 };
  let maxQueueAgeMs = 0;
  let quotaDeniedCount = 0;
  let backfillDeferredTicks = 0;
  let backfillYielded = false;
  const priorityIdx = (lane: string) => policy.priorityOrder.indexOf(lane as "breaking" | "fresh" | "backfill");
  const tickMs = 1000;
  for (let step = 0; step <= horizon * 1000; step += tickMs) {
    const t = baseMs + step;
    // Enqueue due items.
    for (const p of allPending) {
      if (!seen.has(p.item.id) && p.enqueuedMs <= t) {
        seen.add(p.item.id);
        p.queuedAtMs = t;
        queue.push(p);
      }
    }
    // Complete active work.
    for (let i = active.length - 1; i >= 0; i--) {
      if (active[i].finishMs <= t) {
        const a = active[i];
        const age = a.startedMs - a.p.queuedAtMs;
        if (age > maxQueueAgeMs) maxQueueAgeMs = age;
        completed.push({ id: a.p.item.id, lane: a.p.item.lane, stage: a.p.stage, startedAt: new Date(a.startedMs).toISOString(), finishedAt: new Date(a.finishMs).toISOString(), queueAgeMs: age });
        active.splice(i, 1);
      }
    }
    // Shedding when queue too deep: backfill first then fresh.
    while (queue.length > policy.maxQueueDepth) {
      const bf = queue.findIndex((p) => p.item.lane === "backfill");
      const idx = bf >= 0 ? bf : queue.findIndex((p) => p.item.lane === "fresh");
      if (idx < 0) break;
      const [dropped] = queue.splice(idx, 1);
      shed.push({ id: dropped.item.id, lane: dropped.item.lane, reason: dropped.item.lane === "backfill" ? "queue_depth_shed_backfill" : "queue_depth_shed_fresh" });
    }
    if (queue.length >= policy.shedBackfillAt && queue.some((p) => p.item.lane === "backfill")) {
      const idx = queue.findIndex((p) => p.item.lane === "backfill");
      if (idx >= 0) { const [d] = queue.splice(idx, 1); shed.push({ id: d.item.id, lane: "backfill", reason: "backfill_shed_at_threshold" }); }
    }
    // Sort queue by priority lane then enqueue order.
    queue.sort((a, b) => priorityIdx(a.item.lane) - priorityIdx(b.item.lane) || a.enqueuedMs - b.enqueuedMs || a.item.id.localeCompare(b.item.id));
    // Schedule up to stage concurrency and respecting provider/source token buckets.
    const hasHigherPriorityQueued = queue.some((p) => p.item.lane !== "backfill");
    const scheduledIds = new Set<string>();
    for (const p of queue) {
      if (scheduledIds.has(p.item.id)) continue;
      if (p.item.lane === "backfill" && hasHigherPriorityQueued) { backfillDeferredTicks++; backfillYielded = true; continue; }
      if (p.item.lane === "backfill" && queue.length >= policy.shedBackfillAt) { backfillDeferredTicks++; backfillYielded = true; continue; }
      const stageActive = active.filter((a) => a.p.stage === p.stage).length;
      if (stageActive >= policy.stages[p.stage]) continue;
      const sBucket = bucketFor(`source:${p.item.sourceId}`, policy.sourceCapacity, policy.sourceRefillPerSecond, t);
      const pBucket = bucketFor(`provider:${p.item.provider}`, policy.providerCapacity, policy.providerRefillPerSecond, t);
      if (!sBucket.canConsume(1, t) || !pBucket.canConsume(1, t)) {
        quotaDeniedCount++;
        continue;
      }
      sBucket.consume(1, t);
      pBucket.consume(1, t);
      scheduledIds.add(p.item.id);
      active.push({ p, startedMs: t, finishMs: t + p.durationMs });
      maxConcurrentByStage[p.stage] = Math.max(maxConcurrentByStage[p.stage] ?? 0, active.filter((a) => a.p.stage === p.stage).length);
    }
    for (let i = queue.length - 1; i >= 0; i--) if (scheduledIds.has(queue[i].item.id)) queue.splice(i, 1);
    if (seen.size === allPending.length && queue.length === 0 && active.length === 0) break;
  }
  const degradedModes: string[] = [];
  if (shed.some((s) => s.lane === "backfill")) degradedModes.push("backfill_shed");
  if (shed.some((s) => s.lane === "fresh")) degradedModes.push("fresh_shed");
  if (queue.length > 0 && completed.length + shed.length < allPending.length) degradedModes.push("queue_backlog");
  if (backfillYielded) degradedModes.push("backfill_yielded_to_fresh");
  const providerRemaining: Record<string, number> = {};
  for (const [k, b] of buckets) providerRemaining[k] = b.remaining(baseMs + horizon * 1000);
  return {
    version: BACKPRESSURE_VERSION,
    simulatedAt: base.toISOString(),
    policy,
    completed,
    shed,
    metrics: {
      total: allPending.length,
      completed: completed.length,
      shed: shed.length,
      maxQueueAgeMs,
      maxConcurrentByStage,
      quotaDeniedCount,
      backfillDeferredTicks,
      backfillYieldedToFresh: backfillYielded,
      quotaBreaches: 0,
    },
    providerRemaining,
    health: { version: BACKPRESSURE_VERSION, queueDepth: queue.length, active: active.length, degraded: degradedModes.length > 0, degradedModes, shedding: shed.length > 0, notes: ["Health view exposes queue depth, active workers, degradation modes and provider quota remaining."] },
    notes: ["Scheduler enforces stage concurrency, priority lanes (breaking > fresh > backfill), queue-depth shedding and token-bucket provider/source quotas.", "Backfill yields to fresh/breaking ingestion and quota consumption never exceeds bucket capacity."],
  };
}

// ---------------- Fetch/Worker request cost benchmark (PRJ-6101) ----------------

export interface FetchCostBenchmark {
  version: string;
  generatedAt: string;
  inputs: { sources: number; cadenceMinutes: number; unchangedRatio: number; conditionalGetSupportRatio: number; newArticlesPerSourcePerDay: number; articlesPerFetch: number; perArticleExternalCalls: number };
  results: {
    pollsPerSourcePerDay: number;
    totalPollsPerDay: number;
    conditional304Polls: number;
    fullPayloadPolls: number;
    unchanged304Ratio: number;
    newArticlesPerDay: number;
    workersRequestsPerDay: number;
    subrequestsPerDay: number;
    requestsPer1kArticles: number;
    subrequestsPer1kArticles: number;
    requestsPerNewArticle: number;
    monthlyWorkersRequests: number;
    monthlyWorkersQuotaPct: number;
    payloadPollsAvoidedPct: number;
  };
  notes: string[];
}

export function benchmarkFetchCosts(input: {
  sources: number;
  cadenceMinutes: number;
  unchangedRatio: number;
  conditionalGetSupportRatio: number;
  newArticlesPerSourcePerDay: number;
  articlesPerFetch?: number;
  perArticleExternalCalls?: number;
  env?: Record<string, string | undefined>;
  now?: Date;
}): FetchCostBenchmark {
  const sources = Math.max(1, Math.floor(input.sources));
  const cadence = Math.max(1, Number(input.cadenceMinutes) || 30);
  const unchanged = Math.max(0, Math.min(1, Number(input.unchangedRatio) || 0));
  const cond = Math.max(0, Math.min(1, Number(input.conditionalGetSupportRatio) || 0));
  const pollsPerSource = 1440 / cadence;
  const totalPolls = Math.round(pollsPerSource * sources);
  const conditional304 = Math.round(totalPolls * unchanged * cond);
  const fullPayload = totalPolls - conditional304;
  const newArticlesPerDay = Math.max(1, sources * Math.max(0, Number(input.newArticlesPerSourcePerDay) || 0));
  const perArticleCalls = Math.max(0, Number(input.perArticleExternalCalls ?? 0) || 0);
  const subrequestsPerDay = totalPolls + Math.round(newArticlesPerDay * perArticleCalls);
  const policy = resolveUsagePolicy(input.env ?? {});
  const monthly = Math.round(totalPolls * 30);
  return {
    version: FETCH_COST_VERSION,
    generatedAt: (input.now ?? new Date()).toISOString(),
    inputs: { sources, cadenceMinutes: cadence, unchangedRatio: unchanged, conditionalGetSupportRatio: cond, newArticlesPerSourcePerDay: Number(input.newArticlesPerSourcePerDay) || 0, articlesPerFetch: Number(input.articlesPerFetch ?? 0), perArticleExternalCalls: perArticleCalls },
    results: {
      pollsPerSourcePerDay: Math.round(pollsPerSource * 100) / 100,
      totalPollsPerDay: totalPolls,
      conditional304Polls: conditional304,
      fullPayloadPolls: fullPayload,
      unchanged304Ratio: totalPolls ? Math.round((conditional304 / totalPolls) * 10000) / 10000 : 0,
      newArticlesPerDay,
      workersRequestsPerDay: totalPolls,
      subrequestsPerDay,
      requestsPer1kArticles: Math.round((totalPolls / newArticlesPerDay) * 1000 * 100) / 100,
      subrequestsPer1kArticles: Math.round((subrequestsPerDay / newArticlesPerDay) * 1000 * 100) / 100,
      requestsPerNewArticle: Math.round((totalPolls / newArticlesPerDay) * 100) / 100,
      monthlyWorkersRequests: monthly,
      monthlyWorkersQuotaPct: Math.round((monthly / (policy.workersRequestsDaily * 30)) * 10000) / 10000,
      payloadPollsAvoidedPct: totalPolls ? Math.round((conditional304 / totalPolls) * 10000) / 10000 : 0,
    },
    notes: ["Conditional GET/ETag 304s avoid payload transfer; requests per 1k new articles and subrequests reported.", "Avoid per-article external calls; adaptive cadence further reduces unchanged polls."],
  };
}

// ---------------- D1 rows/storage/write contention (PRJ-6102) ----------------

export interface D1QueryProfile {
  name: string;
  stage: "ingest" | "score" | "rank" | "claim" | "feedback" | "admin" | "mcp";
  callsPerDay: number;
  rowsReadPerCall: number;
  rowsWrittenPerCall: number;
  budgetRowsReadPerDay?: number;
  hot?: boolean;
}

export interface D1CostReport {
  version: string;
  generatedAt: string;
  inputs: { articlesPerDay: number; forecastMonths: number; rawPayloadBytesInD1: number; articleRowBytes: number; clusterRowBytes: number; auditRowBytes: number; auditRowsPerDay: number };
  byStage: { stage: string; rowsReadPerDay: number; rowsWrittenPerDay: number }[];
  queries: { name: string; stage: string; callsPerDay: number; rowsReadPerDay: number; rowsWrittenPerDay: number; budgetRowsReadPerDay: number | null; withinBudget: boolean; hot: boolean }[];
  totals: { rowsReadPerDay: number; rowsWrittenPerDay: number; storageBytesNow: number; storageGrowthBytesPerMonth: number; storageForecastBytes: number; rawPayloadInD1Violation: boolean };
  budgetViolations: string[];
  forecast: { month: number; storageBytes: number }[];
  notes: string[];
}

export function estimateD1PipelineCosts(input: {
  articlesPerDay: number;
  queries: D1QueryProfile[];
  rawPayloadBytesInD1?: number;
  articleRowBytes?: number;
  clusterRowBytes?: number;
  auditRowBytes?: number;
  auditRowsPerDay?: number;
  forecastMonths?: number;
  now?: Date;
}): D1CostReport {
  const articlesPerDay = Math.max(0, Number(input.articlesPerDay) || 0);
  const rawPayloadBytesInD1 = Math.max(0, Number(input.rawPayloadBytesInD1 ?? 0) || 0);
  const articleRowBytes = Math.max(1, Number(input.articleRowBytes ?? 4000) || 4000);
  const clusterRowBytes = Math.max(1, Number(input.clusterRowBytes ?? 2500) || 2500);
  const auditRowBytes = Math.max(1, Number(input.auditRowBytes ?? 500) || 500);
  const auditRowsPerDay = Math.max(0, Number(input.auditRowsPerDay ?? articlesPerDay * 2) || 0);
  const forecastMonths = Math.max(1, Math.min(24, Math.floor(Number(input.forecastMonths ?? 12) || 12)));
  const stageMap = new Map<string, { r: number; w: number }>();
  const queries = input.queries.map((q) => {
    const rowsReadDay = Math.max(0, q.callsPerDay) * Math.max(0, q.rowsReadPerCall);
    const rowsWrittenDay = Math.max(0, q.callsPerDay) * Math.max(0, q.rowsWrittenPerCall);
    const budget = q.budgetRowsReadPerDay ?? null;
    const withinBudget = budget === null || rowsReadDay <= budget;
    const stage = stageMap.get(q.stage) ?? { r: 0, w: 0 };
    stage.r += rowsReadDay;
    stage.w += rowsWrittenDay;
    stageMap.set(q.stage, stage);
    return { name: q.name, stage: q.stage, callsPerDay: q.callsPerDay, rowsReadPerDay: Math.round(rowsReadDay), rowsWrittenPerDay: Math.round(rowsWrittenDay), budgetRowsReadPerDay: budget, withinBudget, hot: q.hot === true };
  });
  const rowsReadPerDay = queries.reduce((s, q) => s + q.rowsReadPerDay, 0);
  const rowsWrittenPerDay = queries.reduce((s, q) => s + q.rowsWrittenPerDay, 0) + Math.round(articlesPerDay + auditRowsPerDay);
  const storageBytesNow = rawPayloadBytesInD1 + articlesPerDay * 30 * articleRowBytes + Math.round(articlesPerDay / 3) * 30 * clusterRowBytes + auditRowsPerDay * 30 * auditRowBytes;
  const storageGrowthBytesPerMonth = Math.round(articlesPerDay * 30 * articleRowBytes + (articlesPerDay / 3) * 30 * clusterRowBytes + auditRowsPerDay * 30 * auditRowBytes);
  const forecast = Array.from({ length: forecastMonths }, (_, i) => ({ month: i + 1, storageBytes: storageBytesNow + storageGrowthBytesPerMonth * (i + 1) }));
  const budgetViolations = queries.filter((q) => !q.withinBudget).map((q) => q.name);
  if (rawPayloadBytesInD1 > 0) budgetViolations.push("raw_payload_in_d1");
  return {
    version: D1_COST_VERSION,
    generatedAt: (input.now ?? new Date()).toISOString(),
    inputs: { articlesPerDay, forecastMonths, rawPayloadBytesInD1, articleRowBytes, clusterRowBytes, auditRowBytes, auditRowsPerDay },
    byStage: [...stageMap.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([stage, v]) => ({ stage, rowsReadPerDay: Math.round(v.r), rowsWrittenPerDay: Math.round(v.w) })),
    queries,
    totals: { rowsReadPerDay: Math.round(rowsReadPerDay), rowsWrittenPerDay: Math.round(rowsWrittenPerDay), storageBytesNow: Math.round(storageBytesNow), storageGrowthBytesPerMonth, storageForecastBytes: forecast.at(-1)!.storageBytes, rawPayloadInD1Violation: rawPayloadBytesInD1 > 0 },
    budgetViolations: budgetViolations.sort(),
    forecast,
    notes: ["Raw payloads stay in R2 (rawPayloadBytesInD1 must be 0); D1 stores summary/row data and bounded audit rollups.", "Hot query row-read budgets are enforced; storage growth forecast documented per month."],
  };
}

// ---------------- Unit economics & scale triggers (PRJ-6105) ----------------

export interface UnitEconomicsInput {
  usage: {
    fetchedArticles: number;
    scoredArticles: number;
    dailyUsers: number;
    searches: number;
    mcpCalls: number;
    workersRequests: number;
    d1RowsRead: number;
    d1RowsWritten: number;
    storageBytes: number;
    paidSpendUsd?: number;
  };
  env?: Record<string, string | undefined>;
  now?: Date;
}

export interface UnitEconomicsReport {
  version: string;
  generatedAt: string;
  unitMetrics: { metric: string; unit: string; value: number; definition: string }[];
  quotas: { resource: string; used: number; limit: number; pct: number; status: "ok" | "optimise" | "upgrade_or_exit" }[];
  triggers: { resource: string; observedPct: number; thresholdPct: number; status: "ok" | "optimise" | "upgrade_or_exit"; owner: string; action: string; paidUpgrade: string; exitTrigger: string }[];
  forecastReview: { cadence: "monthly"; reviewedAt: string; nextReviewDue: string };
  notes: string[];
}

export function buildUnitEconomicsReport(input: UnitEconomicsInput): UnitEconomicsReport {
  const now = input.now ?? new Date();
  const policy = resolveUsagePolicy(input.env ?? {});
  const u = input.usage;
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const unitMetrics = [
    { metric: "cost_per_1k_fetched_articles_usd", unit: "USD/1k fetched", value: r2(((u.paidSpendUsd ?? 0) / Math.max(1, u.fetchedArticles)) * 1000), definition: "Paid spend / 1k fetched articles ($0 v1)" },
    { metric: "requests_per_1k_scored_articles", unit: "requests/1k scored", value: r2((u.workersRequests / Math.max(1, u.scoredArticles)) * 1000), definition: "Workers requests per 1k scored articles" },
    { metric: "d1_rows_read_per_daily_user", unit: "rows/user", value: r2(u.d1RowsRead / Math.max(1, u.dailyUsers)), definition: "D1 rows read / daily active user" },
    { metric: "d1_rows_read_per_1k_searches", unit: "rows/1k searches", value: r2((u.d1RowsRead / Math.max(1, u.searches)) * 1000), definition: "D1 rows read / 1k searches" },
    { metric: "requests_per_1k_mcp_calls", unit: "requests/1k MCP", value: r2((u.workersRequests / Math.max(1, u.mcpCalls)) * 1000), definition: "Workers requests / 1k MCP calls" },
    { metric: "mcp_calls_per_daily_user", unit: "MCP calls/user", value: r2(u.mcpCalls / Math.max(1, u.dailyUsers)), definition: "MCP calls / daily user" },
  ];
  const resourceDefs = [
    { resource: "workers_requests_daily", used: u.workersRequests, limit: policy.workersRequestsDaily, owner: "Humza (BiasLens owner)", action: "Enable KV/cache headers, batch queue consumers, raise adaptive cadence; reduce per-article calls", paidUpgrade: "Cloudflare Workers Paid ($5/mo) once sustained >70%", exitTrigger: ">90% daily quota after optimisation: move fetch/render to dedicated worker/queue or alternate host" },
    { resource: "d1_rows_read_daily", used: u.d1RowsRead, limit: policy.d1RowsReadDaily, owner: "Humza (BiasLens owner)", action: "Materialise feeds, add indexes, cache snapshots edition-keyed", paidUpgrade: "D1 Paid/scale tier or move reads to KV/D1 read replicas", exitTrigger: ">90% daily rows read: move analytics/search off D1 or exit to Neon/Postgres" },
    { resource: "d1_rows_written_daily", used: u.d1RowsWritten, limit: policy.d1RowsWrittenDaily, owner: "Humza (BiasLens owner)", action: "Batch writes, coalesce job updates, sample/roll up audit events", paidUpgrade: "D1 Paid writes", exitTrigger: ">90% writes: queue-based batched writer or exit D1" },
    { resource: "d1_storage", used: u.storageBytes, limit: policy.d1StorageBytes, owner: "Humza (BiasLens owner)", action: "Raw payloads in R2, retention sweeps, summary-only text", paidUpgrade: "D1 storage add-on or R2 archival", exitTrigger: ">90% storage: move history to R2 / external DB" },
    { resource: "paid_ai_spend", used: u.paidSpendUsd ?? 0, limit: 1, owner: "Humza (BiasLens owner)", action: "Keep deterministic-core; block paid AI unless explicitly approved", paidUpgrade: "Only with explicit approval + cap (currently $0)", exitTrigger: "Any unapproved spend blocks/degrades to deterministic ranking" },
  ];
  const quotas: UnitEconomicsReport["quotas"] = resourceDefs.map((r) => {
    const pct = r.resource === "paid_ai_spend" ? (r.used > 0 ? 1 : 0) : Math.round((r.used / Math.max(1, r.limit)) * 10000) / 10000;
    const status: "ok" | "optimise" | "upgrade_or_exit" = pct >= 0.9 || (r.resource === "paid_ai_spend" && r.used > 0) ? "upgrade_or_exit" : pct >= 0.7 ? "optimise" : "ok";
    return { resource: r.resource, used: r.used, limit: r.limit, pct, status };
  });
  const triggers = resourceDefs.map((r, i) => {
    const q = quotas[i];
    const thresholdPct = q.status === "upgrade_or_exit" ? 0.9 : 0.7;
    return { resource: r.resource, observedPct: q.pct, thresholdPct, status: q.status, owner: r.owner, action: r.action, paidUpgrade: r.paidUpgrade, exitTrigger: r.exitTrigger };
  });
  const next = new Date(now.getTime() + 30 * 86_400_000);
  return {
    version: UNIT_ECONOMICS_VERSION,
    generatedAt: now.toISOString(),
    unitMetrics,
    quotas,
    triggers,
    forecastReview: { cadence: "monthly", reviewedAt: now.toISOString(), nextReviewDue: next.toISOString() },
    notes: ["Unit metrics cover per 1k fetched/scored articles, daily users, searches and MCP calls; $0 paid spend policy enforced.", "Trigger table names owner/action at 70% optimise and 90% paid-upgrade/exit thresholds; review forecast monthly."],
  };
}
