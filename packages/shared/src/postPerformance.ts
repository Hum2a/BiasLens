/**
 * Post-performance feedback ingestion (manual/API/CSV) keyed by meme fingerprint:
 * joins to story/angle/format, normalises by account baseline + post age, flags stale
 * metrics and makes import idempotent (PRJ-5899). Deterministic/offline, $0.
 */

export const POST_PERFORMANCE_VERSION = "post-performance-v1";
export const DEFAULT_POST_PERFORMANCE_STALE_HOURS = 72;
export const DEFAULT_ACCOUNT_BASELINE = { likes: 100, comments: 10, shares: 5, saves: 5 };

export interface PostPerformanceInput {
  postId: string;
  fingerprint?: string | null;
  handoffId?: string | null;
  storyId?: string | null;
  clusterId?: string | null;
  agent?: string | null;
  angleId?: string | null;
  formatId?: string | null;
  platform?: string | null;
  postedAt: string;
  measuredAt?: string | null;
  likes: number;
  comments: number;
  shares: number;
  saves: number;
  /** Accounts that saw it, and new followers it brought (PRJ-5829). */
  reach?: number | null;
  follows?: number | null;
  accountBaseline?: { likes: number; comments: number; shares: number; saves: number } | null;
  source?: "manual" | "api" | "csv";
}

export interface PostPerformanceRecord {
  version: string;
  recordId: string;
  postKey: string;
  idempotencyKey: string;
  fingerprint: string | null;
  postId: string;
  platform: string;
  joins: { storyId: string | null; clusterId: string | null; handoffId: string | null; agent: string | null; angleId: string | null; formatId: string | null };
  metrics: { likes: number; comments: number; shares: number; saves: number; reach?: number | null; follows?: number | null; weightedEngagement: number };
  normalised: { postAgeHours: number; baselineEngagementPerDay: number; engagementPerHour: number; relativePerformance: number; normalisedScore: number; baselineUsed: boolean };
  postedAt: string;
  measuredAt: string;
  stale: boolean;
  staleReason: string | null;
  source: "manual" | "api" | "csv";
  provenance: { version: string; rule: string; dayBucket: string; ingestedAt: string };
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}
function hash16(s: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

function weighted(m: { likes: number; comments: number; shares: number; saves: number }): number {
  return m.likes + 2 * m.comments + 3 * m.shares + 2 * m.saves;
}

function validateMetrics(row: PostPerformanceInput): string | null {
  for (const k of ["likes", "comments", "shares", "saves"] as const) {
    const v = Number(row[k]);
    if (!Number.isFinite(v) || v < 0) return `${k} must be a non-negative number`;
  }
  for (const k of ["reach", "follows"] as const) {
    const v = row[k];
    if (v !== null && v !== undefined && !(Number.isFinite(Number(v)) && Number(v) >= 0)) return `${k} must be a non-negative number`;
  }
  return null;
}

/** Normalise one post's metrics by account baseline and post age; flags stale/out-of-order metrics. */
export function normalisePostMetrics(row: PostPerformanceInput, opts: { now?: Date; staleAfterHours?: number } = {}): PostPerformanceRecord {
  const now = opts.now ?? new Date();
  const staleAfterHours = Number.isFinite(Number(opts.staleAfterHours)) ? Math.max(1, Number(opts.staleAfterHours)) : DEFAULT_POST_PERFORMANCE_STALE_HOURS;
  if (!row.postId?.trim()) throw new Error("postId is required");
  const postedMs = Date.parse(row.postedAt);
  if (!Number.isFinite(postedMs)) throw new Error("postedAt must be a valid ISO date-time");
  const measuredRaw = row.measuredAt ?? row.postedAt;
  const measuredMs = Date.parse(measuredRaw);
  if (!Number.isFinite(measuredMs)) throw new Error("measuredAt must be a valid ISO date-time");
  if (measuredMs < postedMs) throw new Error("measuredAt cannot be before postedAt");
  const err = validateMetrics(row);
  if (err) throw new Error(err);
  const metrics = { likes: Number(row.likes), comments: Number(row.comments), shares: Number(row.shares), saves: Number(row.saves), ...(row.reach == null ? {} : { reach: Number(row.reach) }), ...(row.follows == null ? {} : { follows: Number(row.follows) }), weightedEngagement: 0 };
  metrics.weightedEngagement = weighted(metrics);
  const baseline = row.accountBaseline ?? DEFAULT_ACCOUNT_BASELINE;
  const baselineWeighted = weighted({ likes: Math.max(1, Number(baseline.likes) || 1), comments: Math.max(0, Number(baseline.comments) || 0), shares: Math.max(0, Number(baseline.shares) || 0), saves: Math.max(0, Number(baseline.saves) || 0) });
  const postAgeHours = Math.max(1 / 6, (measuredMs - postedMs) / 3_600_000);
  const engagementPerHour = round4(metrics.weightedEngagement / postAgeHours);
  const baselinePerHour = baselineWeighted / 24;
  const relativePerformance = round4(engagementPerHour / Math.max(1e-9, baselinePerHour));
  const normalisedScore = Math.round(clamp(relativePerformance, 0, 2) * 50);
  const ageOfMeasurementHours = (now.getTime() - measuredMs) / 3_600_000;
  const stale = ageOfMeasurementHours > staleAfterHours;
  const staleReason = stale ? `measured_${Math.round(ageOfMeasurementHours)}h_ago_exceeds_${staleAfterHours}h` : null;
  const fingerprint = row.fingerprint?.trim() || null;
  const postKey = fingerprint ? `fp:${fingerprint}` : `post:${row.platform ?? "unknown"}:${row.postId.trim()}`;
  const idempotencyKey = `perf:${postKey}:${new Date(measuredMs).toISOString()}`;
  const recordId = `perf_${hash16(idempotencyKey).slice(0, 16)}`;
  return {
    version: POST_PERFORMANCE_VERSION,
    recordId,
    postKey,
    idempotencyKey,
    fingerprint,
    postId: row.postId.trim(),
    platform: (row.platform ?? "instagram").trim().toLowerCase(),
    joins: {
      storyId: row.storyId?.trim() || null,
      clusterId: row.clusterId?.trim() || null,
      handoffId: row.handoffId?.trim() || null,
      agent: row.agent?.trim() || null,
      angleId: row.angleId?.trim() || null,
      formatId: row.formatId?.trim() || null,
    },
    metrics,
    normalised: { postAgeHours: round4(postAgeHours), baselineEngagementPerDay: round4(baselineWeighted), engagementPerHour, relativePerformance, normalisedScore, baselineUsed: Boolean(row.accountBaseline) },
    postedAt: new Date(postedMs).toISOString(),
    measuredAt: new Date(measuredMs).toISOString(),
    stale,
    staleReason,
    source: row.source ?? "manual",
    provenance: { version: POST_PERFORMANCE_VERSION, rule: "weighted engagement (likes+2*comments+3*shares+2*saves) per hour vs account baseline per day; score 0..100 from relative performance; stale if measurement older than staleAfterHours", dayBucket: new Date(measuredMs).toISOString().slice(0, 10), ingestedAt: now.toISOString() },
  };
}

/** Idempotent ingestion: repeated rows with same identity+measuredAt are ignored, invalid rows reported. */
export function ingestPostPerformance(
  existing: PostPerformanceRecord[],
  rows: PostPerformanceInput[],
  opts: { now?: Date; staleAfterHours?: number } = {},
): { records: PostPerformanceRecord[]; added: PostPerformanceRecord[]; duplicates: string[]; invalid: { index: number; postId: string | null; error: string }[] } {
  const now = opts.now ?? new Date();
  const byKey = new Map<string, PostPerformanceRecord>();
  for (const r of existing) byKey.set(r.idempotencyKey, r);
  const added: PostPerformanceRecord[] = [];
  const duplicates: string[] = [];
  const invalid: { index: number; postId: string | null; error: string }[] = [];
  rows.forEach((row, index) => {
    try {
      const rec = normalisePostMetrics(row, { now, staleAfterHours: opts.staleAfterHours });
      if (byKey.has(rec.idempotencyKey)) {
        duplicates.push(rec.idempotencyKey);
        return;
      }
      byKey.set(rec.idempotencyKey, rec);
      added.push(rec);
    } catch (err) {
      invalid.push({ index, postId: typeof row?.postId === "string" ? row.postId : null, error: (err as Error).message });
    }
  });
  return { records: [...byKey.values()].sort((a, b) => a.measuredAt.localeCompare(b.measuredAt) || a.recordId.localeCompare(b.recordId)), added, duplicates, invalid };
}

/** Parse simple CSV export of post metrics (header row required, comma separated, no embedded commas). */
export function parsePostPerformanceCsv(csv: string): { rows: PostPerformanceInput[]; errors: { line: number; error: string }[] } {
  const lines = String(csv ?? "").replace(/\r/g, "").split("\n").map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return { rows: [], errors: [{ line: 0, error: "empty CSV" }] };
  const headers = lines[0].split(",").map((h) => h.trim());
  const required = ["postId", "postedAt", "likes", "comments", "shares", "saves"];
  const missing = required.filter((h) => !headers.includes(h));
  if (missing.length) return { rows: [], errors: [{ line: 1, error: `missing columns: ${missing.join(", ")}` }] };
  const rows: PostPerformanceInput[] = [];
  const errors: { line: number; error: string }[] = [];
  lines.slice(1).forEach((line, i) => {
    const cells = line.split(",").map((c) => c.trim());
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => { obj[h] = cells[idx] ?? ""; });
    const row: PostPerformanceInput = {
      postId: obj.postId,
      fingerprint: obj.fingerprint || null,
      handoffId: obj.handoffId || null,
      storyId: obj.storyId || null,
      clusterId: obj.clusterId || null,
      agent: obj.agent || null,
      angleId: obj.angleId || null,
      formatId: obj.formatId || null,
      platform: obj.platform || "instagram",
      postedAt: obj.postedAt,
      measuredAt: obj.measuredAt || null,
      likes: Number(obj.likes),
      comments: Number(obj.comments),
      shares: Number(obj.shares),
      saves: Number(obj.saves),
      ...(obj.reach ? { reach: Number(obj.reach) } : {}),
      ...(obj.follows ? { follows: Number(obj.follows) } : {}),
      source: "csv",
      accountBaseline: obj.accountBaselineLikes ? { likes: Number(obj.accountBaselineLikes), comments: Number(obj.accountBaselineComments || 0), shares: Number(obj.accountBaselineShares || 0), saves: Number(obj.accountBaselineSaves || 0) } : null,
    };
    if (!row.postId || !row.postedAt) errors.push({ line: i + 2, error: "postId and postedAt are required" });
    else rows.push(row);
  });
  return { rows, errors };
}

export interface PostPerformanceSummary {
  version: string;
  generatedAt: string;
  totals: { records: number; stale: number; platforms: string[]; avgNormalisedScore: number };
  byStory: { key: string; count: number; avgNormalisedScore: number; staleCount: number; latestMeasuredAt: string }[];
  byAngle: { key: string; count: number; avgNormalisedScore: number; staleCount: number; latestMeasuredAt: string }[];
  byFormat: { key: string; count: number; avgNormalisedScore: number; staleCount: number; latestMeasuredAt: string }[];
  notes: string[];
}

/** Summarise joined performance by story/angle/format (null join keys grouped as "unknown"). */
export function buildPostPerformanceSummary(records: PostPerformanceRecord[], now: Date = new Date()): PostPerformanceSummary {
  const agg = (keyOf: (r: PostPerformanceRecord) => string | null) => {
    const map = new Map<string, { scores: number[]; stale: number; latest: string }>();
    for (const r of records) {
      const k = keyOf(r) ?? "unknown";
      const cur = map.get(k) ?? { scores: [], stale: 0, latest: "" };
      cur.scores.push(r.normalised.normalisedScore);
      if (r.stale) cur.stale++;
      if (r.measuredAt > cur.latest) cur.latest = r.measuredAt;
      map.set(k, cur);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([key, v]) => ({ key, count: v.scores.length, avgNormalisedScore: Math.round((v.scores.reduce((s, x) => s + x, 0) / v.scores.length) * 100) / 100, staleCount: v.stale, latestMeasuredAt: v.latest }));
  };
  const avg = records.length ? Math.round((records.reduce((s, r) => s + r.normalised.normalisedScore, 0) / records.length) * 100) / 100 : 0;
  return {
    version: POST_PERFORMANCE_VERSION,
    generatedAt: now.toISOString(),
    totals: { records: records.length, stale: records.filter((r) => r.stale).length, platforms: [...new Set(records.map((r) => r.platform))].sort(), avgNormalisedScore: avg },
    byStory: agg((r) => r.joins.storyId),
    byAngle: agg((r) => r.joins.angleId),
    byFormat: agg((r) => r.joins.formatId),
    notes: ["Metrics join to story/angle/format via fingerprint/handoff/post ids; metrics older than staleAfterHours are flagged stale.", "Import is idempotent by post identity + measuredAt; no double-counting on repeated CSV/API uploads."],
  };
}
