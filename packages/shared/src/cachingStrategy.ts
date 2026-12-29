/**
 * Cache strategy matrix, HTTP conditional caching helpers, KV hot config/kill-switch
 * semantics, semantic AI result cache and image handling policy (PRJ-6086, PRJ-6087,
 * PRJ-6088, PRJ-6090, PRJ-6097). Deterministic/offline, $0.
 */
import { hashText64 } from "./memeDedupe";

export const CACHE_STRATEGY_VERSION = "cache-strategy-v1";
export const KV_CONFIG_VERSION = "kv-config-v1";
export const SEMANTIC_CACHE_VERSION = "semantic-ai-cache-v1";
export const IMAGE_POLICY_VERSION = "image-handling-policy-v1";

// ---------------- Cache matrix (PRJ-6086) ----------------

export type CacheSurface =
  | "static_assets"
  | "ranking_snapshot"
  | "feed_api"
  | "article_source_pages"
  | "api_public_config"
  | "api_authorised"
  | "mcp"
  | "kv_pointers_flags";

export interface CacheMatrixRow {
  surface: CacheSurface;
  visibility: "public" | "private" | "internal";
  cacheControl: string;
  ttlSeconds: number;
  swrSeconds: number;
  keyTemplate: string;
  editionKeyed: boolean;
  invalidation: string;
  staleBoundSeconds: number;
  vary: string[];
  notes: string;
}

export const CACHE_MATRIX: CacheMatrixRow[] = [
  { surface: "static_assets", visibility: "public", cacheControl: "public, max-age=31536000, immutable", ttlSeconds: 31_536_000, swrSeconds: 0, keyTemplate: "asset:{hashedPath}", editionKeyed: false, invalidation: "content-hash filename change", staleBoundSeconds: 31_536_000, vary: ["Accept-Encoding"], notes: "Immutable hashed assets only." },
  { surface: "ranking_snapshot", visibility: "public", cacheControl: "public, max-age=30, stale-while-revalidate=60", ttlSeconds: 30, swrSeconds: 60, keyTemplate: "snapshot:{editionId}:{preset}:{filtersHash}", editionKeyed: true, invalidation: "edition pointer swap changes key prefix (no purge storm)", staleBoundSeconds: 90, vary: ["Accept-Encoding"], notes: "Edition-keyed ranking snapshots; stale bound = TTL + SWR." },
  { surface: "feed_api", visibility: "public", cacheControl: "public, max-age=30, stale-while-revalidate=60", ttlSeconds: 30, swrSeconds: 60, keyTemplate: "feed:{editionId}:{queryHash}", editionKeyed: true, invalidation: "edition sweep / key-prefix change", staleBoundSeconds: 90, vary: ["Accept-Encoding"], notes: "ETag strong snapshot tag; 304 on If-None-Match." },
  { surface: "article_source_pages", visibility: "public", cacheControl: "public, max-age=60, stale-while-revalidate=120", ttlSeconds: 60, swrSeconds: 120, keyTemplate: "page:{path}:{queryHash}", editionKeyed: false, invalidation: "short TTL + write-through purge", staleBoundSeconds: 180, vary: ["Accept-Encoding"], notes: "Short SWR for freshness." },
  { surface: "api_public_config", visibility: "public", cacheControl: "public, max-age=300, stale-while-revalidate=600", ttlSeconds: 300, swrSeconds: 600, keyTemplate: "config:{resource}:{version}", editionKeyed: false, invalidation: "version/etag change", staleBoundSeconds: 900, vary: ["Accept-Encoding"], notes: "Registry/methodology/model metadata." },
  { surface: "api_authorised", visibility: "private", cacheControl: "private, no-store", ttlSeconds: 0, swrSeconds: 0, keyTemplate: "never-shared:{authId}:{queryHash}", editionKeyed: false, invalidation: "never cache in shared cache", staleBoundSeconds: 0, vary: ["Authorization", "Accept-Encoding"], notes: "Authorised responses must be private/no-store." },
  { surface: "mcp", visibility: "private", cacheControl: "private, no-store", ttlSeconds: 0, swrSeconds: 0, keyTemplate: "never-shared:mcp:{authId}:{rpcId}", editionKeyed: false, invalidation: "never cache in shared cache", staleBoundSeconds: 0, vary: ["Authorization"], notes: "Scoped MCP responses are never shared-cached." },
  { surface: "kv_pointers_flags", visibility: "internal", cacheControl: "no-store", ttlSeconds: 300, swrSeconds: 0, keyTemplate: "kv:{env}:{key}", editionKeyed: false, invalidation: "versioned KV writes + audit", staleBoundSeconds: 3600, vary: [], notes: "KV only for pointers/flags/health summaries, never content caches." },
];

export function cachePolicyForSurface(surface: CacheSurface, opts: { authorized?: boolean; editionId?: string } = {}): CacheMatrixRow {
  const row = CACHE_MATRIX.find((r) => r.surface === surface);
  if (!row) throw new Error(`Unknown cache surface: ${surface}`);
  if (opts.authorized) {
    const auth = CACHE_MATRIX.find((r) => r.surface === "api_authorised")!;
    return { ...auth, notes: `Authorised request overrides ${surface}: private, no-store.` };
  }
  if (opts.editionId) return { ...row, keyTemplate: row.keyTemplate.replace("{editionId}", opts.editionId) };
  return { ...row };
}

export function isWithinStaleBound(ageSeconds: number, surface: CacheSurface): boolean {
  const row = CACHE_MATRIX.find((r) => r.surface === surface);
  if (!row) return false;
  return Number.isFinite(ageSeconds) && ageSeconds >= 0 && ageSeconds <= row.staleBoundSeconds;
}

// ---------------- HTTP ETag / conditional responses (PRJ-6087) ----------------

export function computeResourceEtag(input: { resourceKey: string; payload: unknown; editionId?: string; weak?: boolean }): string {
  const material = `${input.resourceKey}|${input.editionId ?? ""}|${typeof input.payload === "string" ? input.payload : JSON.stringify(input.payload)}`;
  const tag = `${hashText64(material)}${hashText64(`${material.length}|${input.resourceKey}`)}`.slice(0, 32);
  return input.weak ? `W/"${tag}"` : `"${tag}"`;
}

export function evaluateConditionalRequest(input: { etag: string; ifNoneMatch?: string | null }): { status: 200 | 304; headers: Record<string, string>; body: "full" | "empty" } {
  const normalized = input.etag.replace(/^W\//, "");
  const candidates = (input.ifNoneMatch ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => s.replace(/^W\//, ""));
  const matched = candidates.includes("*") || candidates.includes(normalized);
  if (matched) return { status: 304, headers: { ETag: input.etag, Vary: "Accept-Encoding, Authorization" }, body: "empty" };
  return { status: 200, headers: { ETag: input.etag, "Cache-Control": "public, max-age=30, stale-while-revalidate=60", Vary: "Accept-Encoding" }, body: "full" };
}

export interface EditionPointer {
  version: string;
  currentEditionId: string;
  previousEditionId: string | null;
  swappedAt: string;
}

export function createEditionPointer(currentEditionId: string, nextEditionId: string, now: Date = new Date()): EditionPointer {
  if (!currentEditionId?.trim() || !nextEditionId?.trim()) throw new Error("edition ids are required");
  return { version: CACHE_STRATEGY_VERSION, currentEditionId: nextEditionId, previousEditionId: currentEditionId, swappedAt: now.toISOString() };
}

export function editionSnapshotEtag(pointer: EditionPointer, snapshot: unknown): string {
  return computeResourceEtag({ resourceKey: `snapshot:${pointer.currentEditionId}`, payload: snapshot, editionId: pointer.currentEditionId });
}

export function simulateCacheTraffic(entries: { surface: CacheSurface; cacheHit: boolean; originFetch: boolean }[]): {
  version: string;
  totalRequests: number;
  cacheHits: number;
  originRequests: number;
  hitRatio: number;
  originRatio: number;
  bySurface: Record<string, { requests: number; hits: number; originRequests: number; hitRatio: number }>;
} {
  const bySurface: Record<string, { requests: number; hits: number; originRequests: number; hitRatio: number }> = {};
  for (const e of entries) {
    const cur = bySurface[e.surface] ?? { requests: 0, hits: 0, originRequests: 0, hitRatio: 0 };
    cur.requests++;
    if (e.cacheHit) cur.hits++;
    if (e.originFetch) cur.originRequests++;
    bySurface[e.surface] = cur;
  }
  for (const v of Object.values(bySurface)) v.hitRatio = v.requests ? Math.round((v.hits / v.requests) * 10000) / 10000 : 0;
  const total = entries.length;
  const hits = entries.filter((e) => e.cacheHit).length;
  const origin = entries.filter((e) => e.originFetch).length;
  return { version: CACHE_STRATEGY_VERSION, totalRequests: total, cacheHits: hits, originRequests: origin, hitRatio: total ? Math.round((hits / total) * 10000) / 10000 : 0, originRatio: total ? Math.round((origin / total) * 10000) / 10000 : 0, bySurface };
}

// ---------------- KV hot config, flags & pointers (PRJ-6088) ----------------

export interface KvRecord {
  key: string;
  value: unknown;
  version: number;
  updatedAt: string;
  expiresAt: string | null;
  updatedBy: string;
  reason: string;
}

export interface KvConfigState {
  version: string;
  records: Record<string, KvRecord>;
  writeLog: { at: string; key: string; actor: string; reason: string; version: number }[];
  maxWritesPerMinute: number;
  staleToleranceSeconds: number;
}

export function createKvConfigState(opts: { maxWritesPerMinute?: number; staleToleranceSeconds?: number } = {}): KvConfigState {
  return {
    version: KV_CONFIG_VERSION,
    records: {},
    writeLog: [],
    maxWritesPerMinute: Math.max(1, Math.floor(Number(opts.maxWritesPerMinute ?? 60) || 60)),
    staleToleranceSeconds: Math.max(0, Number(opts.staleToleranceSeconds ?? 3600) || 3600),
  };
}

export function kvSet(state: KvConfigState, input: { key: string; value: unknown; actor: string; reason: string; now?: Date; ttlSeconds?: number | null }): { ok: boolean; error: string | null; state: KvConfigState; record: KvRecord | null } {
  const now = input.now ?? new Date();
  const actor = input.actor.trim();
  const reason = input.reason.trim();
  const key = input.key.trim();
  if (!key) return { ok: false, error: "key_required", state, record: null };
  if (!actor) return { ok: false, error: "actor_required", state, record: null };
  if (reason.length < 3) return { ok: false, error: "reason_required", state, record: null };
  const windowStart = now.getTime() - 60_000;
  const recentWrites = state.writeLog.filter((w) => Date.parse(w.at) >= windowStart).length;
  if (recentWrites >= state.maxWritesPerMinute) return { ok: false, error: "kv_write_rate_budget_exceeded", state, record: null };
  const prior = state.records[key];
  const ttl = input.ttlSeconds === undefined ? 300 : input.ttlSeconds;
  const record: KvRecord = {
    key,
    value: input.value,
    version: (prior?.version ?? 0) + 1,
    updatedAt: now.toISOString(),
    expiresAt: ttl === null ? null : new Date(now.getTime() + Math.max(1, Number(ttl)) * 1000).toISOString(),
    updatedBy: actor,
    reason,
  };
  const next: KvConfigState = {
    ...state,
    records: { ...state.records, [key]: record },
    writeLog: [...state.writeLog, { at: now.toISOString(), key, actor, reason, version: record.version }],
  };
  return { ok: true, error: null, state: next, record };
}

export function kvGet(state: KvConfigState, key: string, now: Date = new Date(), opts: { allowStaleSeconds?: number } = {}): { hit: boolean; value: unknown; version: number | null; stale: boolean; expired: boolean; source: "kv" | "stale_kv" | "default_fallback"; reason: string | null } {
  const rec = state.records[key];
  if (!rec) return { hit: false, value: null, version: null, stale: false, expired: false, source: "default_fallback", reason: "missing_key" };
  const nowMs = now.getTime();
  const updMs = Date.parse(rec.updatedAt);
  const expMs = rec.expiresAt ? Date.parse(rec.expiresAt) : Infinity;
  const expired = nowMs > expMs;
  const ageSeconds = (nowMs - updMs) / 1000;
  const tolerate = opts.allowStaleSeconds ?? state.staleToleranceSeconds;
  if (expired && ageSeconds > tolerate) return { hit: false, value: null, version: rec.version, stale: true, expired: true, source: "default_fallback", reason: "expired_beyond_stale_tolerance" };
  if (expired) return { hit: true, value: rec.value, version: rec.version, stale: true, expired: true, source: "stale_kv", reason: "expired_within_tolerance" };
  return { hit: true, value: rec.value, version: rec.version, stale: false, expired: false, source: "kv", reason: null };
}

export interface ResolvedRuntimeFlags {
  version: string;
  flags: Record<string, unknown>;
  disabledSources: string[];
  disabledAiTasks: string[];
  killSwitches: string[];
  staleKeys: string[];
  missingKeys: string[];
}

/** Resolve KV flags/kill switches tolerantly; stale values still apply until beyond tolerance. */
export function resolveKvRuntimeFlags(state: KvConfigState, now: Date = new Date(), keys?: string[]): ResolvedRuntimeFlags {
  const keysToRead = keys ?? Object.keys(state.records).sort();
  const flags: Record<string, unknown> = {};
  const disabledSources = new Set<string>();
  const disabledAiTasks = new Set<string>();
  const killSwitches = new Set<string>();
  const staleKeys: string[] = [];
  const missingKeys: string[] = [];
  for (const key of keysToRead) {
    const got = kvGet(state, key, now);
    if (!got.hit) {
      missingKeys.push(key);
      continue;
    }
    flags[key] = got.value;
    if (got.stale) staleKeys.push(key);
    if (key.startsWith("flag:disable_source:") && got.value === true) disabledSources.add(key.slice("flag:disable_source:".length));
    if (key.startsWith("flag:disable_ai_task:") && got.value === true) disabledAiTasks.add(key.slice("flag:disable_ai_task:".length));
    if (key.startsWith("kill_switch:") && got.value === true) killSwitches.add(key.slice("kill_switch:".length));
  }
  return { version: KV_CONFIG_VERSION, flags, disabledSources: [...disabledSources].sort(), disabledAiTasks: [...disabledAiTasks].sort(), killSwitches: [...killSwitches].sort(), staleKeys: staleKeys.sort(), missingKeys: missingKeys.sort() };
}

export function readEditionPointerFromKv(state: KvConfigState, key: string, now: Date = new Date()): { editionId: string | null; stale: boolean; source: "kv" | "stale_kv" | "default_fallback"; safeFallback: "edition_pointer" | "last_known_edition_stale" | "headline_only_no_pointer"; reason: string | null } {
  const got = kvGet(state, key, now);
  const value = got.hit && got.value && typeof got.value === "object" ? (got.value as { editionId?: unknown }).editionId : typeof got.value === "string" ? got.value : null;
  if (!got.hit || typeof value !== "string" || !value.trim()) {
    return { editionId: null, stale: true, source: "default_fallback", safeFallback: "headline_only_no_pointer", reason: got.reason ?? "invalid_pointer" };
  }
  if (got.stale) return { editionId: value, stale: true, source: "stale_kv", safeFallback: "last_known_edition_stale", reason: "pointer_expired_within_tolerance" };
  return { editionId: value, stale: false, source: "kv", safeFallback: "edition_pointer", reason: null };
}

export function kvWriteBudgetReport(state: KvConfigState, now: Date = new Date()): { maxWritesPerMinute: number; usedLastMinute: number; remaining: number; withinBudget: boolean; windowStart: string } {
  const start = new Date(now.getTime() - 60_000).toISOString();
  const used = state.writeLog.filter((w) => Date.parse(w.at) >= now.getTime() - 60_000).length;
  return { maxWritesPerMinute: state.maxWritesPerMinute, usedLastMinute: used, remaining: Math.max(0, state.maxWritesPerMinute - used), withinBudget: used <= state.maxWritesPerMinute, windowStart: start };
}

// ---------------- Semantic AI result cache (PRJ-6097) ----------------

export const SEMANTIC_NEAR_DUPLICATE_THRESHOLD = 0.92;

export interface SemanticCacheQuery {
  task: string;
  inputText: string;
  rubricVersion: string;
  modelVersion: string;
  promptVersion: string;
  provider?: string;
}

export interface SemanticCacheRecord {
  cacheKey: string;
  query: SemanticCacheQuery;
  normalizedText: string;
  output: unknown;
  confidence: number;
  createdAt: string;
  hits: number;
  provenance: { version: string; inputHash: string; rubricVersion: string; modelVersion: string; promptVersion: string };
}

export interface SemanticAiCache {
  version: string;
  nearDuplicateThreshold: number;
  records: Record<string, SemanticCacheRecord>;
  stats: { requests: number; exactHits: number; nearDuplicateReuses: number; misses: number; stored: number; estimatedSavedUsd: number };
}

export function createSemanticAiCache(threshold: number = SEMANTIC_NEAR_DUPLICATE_THRESHOLD): SemanticAiCache {
  const t = Number.isFinite(threshold) ? Math.max(0.5, Math.min(1, threshold)) : SEMANTIC_NEAR_DUPLICATE_THRESHOLD;
  return { version: SEMANTIC_CACHE_VERSION, nearDuplicateThreshold: t, records: {}, stats: { requests: 0, exactHits: 0, nearDuplicateReuses: 0, misses: 0, stored: 0, estimatedSavedUsd: 0 } };
}

function normInput(s: string): string {
  return String(s ?? "").toLowerCase().replace(/\s+/g, " ").replace(/[^a-z0-9\s]/g, "").trim();
}

export function computeExactAiCacheKey(q: SemanticCacheQuery): string {
  const material = `${q.task}|${normInput(q.inputText)}|${q.rubricVersion}|${q.modelVersion}|${q.promptVersion}|${q.provider ?? ""}`;
  return `aicache_${hashText64(material).slice(0, 24)}`;
}

function tokenSet(s: string): Set<string> {
  return new Set(normInput(s).split(" ").filter((w) => w.length > 1));
}
function similarity(a: string, b: string): number {
  const A = tokenSet(a);
  const B = tokenSet(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return Math.round((inter / (A.size + B.size - inter)) * 10000) / 10000;
}

export function storeSemanticAiResult(cache: SemanticAiCache, query: SemanticCacheQuery, output: unknown, confidence: number, now: Date = new Date()): SemanticCacheRecord {
  const key = computeExactAiCacheKey(query);
  const existing = cache.records[key];
  const rec: SemanticCacheRecord = {
    cacheKey: key,
    query: { ...query },
    normalizedText: normInput(query.inputText),
    output: JSON.parse(JSON.stringify(output ?? null)),
    confidence: Math.max(0, Math.min(1, Number(confidence) || 0)),
    createdAt: existing?.createdAt ?? now.toISOString(),
    hits: existing?.hits ?? 0,
    provenance: { version: SEMANTIC_CACHE_VERSION, inputHash: hashText64(normInput(query.inputText)).slice(0, 16), rubricVersion: query.rubricVersion, modelVersion: query.modelVersion, promptVersion: query.promptVersion },
  };
  cache.records[key] = rec;
  if (!existing) cache.stats.stored++;
  return rec;
}

export function lookupSemanticAiResult(cache: SemanticAiCache, query: SemanticCacheQuery, opts: { allowNearDuplicate?: boolean; threshold?: number; savedUsdPerCall?: number } = {}): {
  hit: boolean;
  mode: "exact" | "near_duplicate" | "miss";
  output: unknown;
  confidence: number | null;
  confidencePenalty: number;
  labelledNearDuplicateReuse: boolean;
  provenance: { sourceCacheKey: string; similarity: number; sourceInputText: string; label: string; versions: { rubricVersion: string; modelVersion: string; promptVersion: string } } | null;
  savedUsd: number;
  stats: SemanticAiCache["stats"];
} {
  cache.stats.requests++;
  const saved = Math.max(0, Number(opts.savedUsdPerCall ?? 0) || 0);
  const key = computeExactAiCacheKey(query);
  const exact = cache.records[key];
  if (exact) {
    exact.hits++;
    cache.stats.exactHits++;
    cache.stats.estimatedSavedUsd = Math.round((cache.stats.estimatedSavedUsd + saved) * 1_000_000) / 1_000_000;
    return { hit: true, mode: "exact", output: JSON.parse(JSON.stringify(exact.output)), confidence: exact.confidence, confidencePenalty: 0, labelledNearDuplicateReuse: false, provenance: { sourceCacheKey: key, similarity: 1, sourceInputText: exact.query.inputText, label: "exact_cache_hit", versions: { rubricVersion: exact.query.rubricVersion, modelVersion: exact.query.modelVersion, promptVersion: exact.query.promptVersion } }, savedUsd: saved, stats: { ...cache.stats } };
  }
  if (opts.allowNearDuplicate !== false) {
    const threshold = opts.threshold === undefined ? cache.nearDuplicateThreshold : Math.max(0.5, Math.min(1, opts.threshold));
    let best: { rec: SemanticCacheRecord; sim: number } | null = null;
    for (const rec of Object.values(cache.records)) {
      if (rec.query.task !== query.task || rec.query.rubricVersion !== query.rubricVersion || rec.query.modelVersion !== query.modelVersion || rec.query.promptVersion !== query.promptVersion || (rec.query.provider ?? "") !== (query.provider ?? "")) continue;
      const sim = similarity(rec.query.inputText, query.inputText);
      if (sim >= threshold && (!best || sim > best.sim)) best = { rec, sim };
    }
    if (best) {
      cache.stats.nearDuplicateReuses++;
      cache.stats.estimatedSavedUsd = Math.round((cache.stats.estimatedSavedUsd + saved) * 1_000_000) / 1_000_000;
      const penalty = 0.15;
      return {
        hit: true,
        mode: "near_duplicate",
        output: JSON.parse(JSON.stringify(best.rec.output)),
        confidence: Math.round(Math.max(0, best.rec.confidence - penalty) * 10000) / 10000,
        confidencePenalty: penalty,
        labelledNearDuplicateReuse: true,
        provenance: { sourceCacheKey: best.rec.cacheKey, similarity: best.sim, sourceInputText: best.rec.query.inputText, label: "near_duplicate_reuse", versions: { rubricVersion: query.rubricVersion, modelVersion: query.modelVersion, promptVersion: query.promptVersion } },
        savedUsd: saved,
        stats: { ...cache.stats },
      };
    }
  }
  cache.stats.misses++;
  return { hit: false, mode: "miss", output: null, confidence: null, confidencePenalty: 0, labelledNearDuplicateReuse: false, provenance: null, savedUsd: 0, stats: { ...cache.stats } };
}

export function invalidateSemanticCacheForVersionChange(cache: SemanticAiCache, change: { rubricVersion?: string; modelVersion?: string; promptVersion?: string }): { invalidatedKeys: string[]; keptKeys: string[] } {
  const invalidatedKeys: string[] = [];
  const keptKeys: string[] = [];
  for (const [key, rec] of Object.entries(cache.records)) {
    const mismatch = (change.rubricVersion && rec.query.rubricVersion !== change.rubricVersion) || (change.modelVersion && rec.query.modelVersion !== change.modelVersion) || (change.promptVersion && rec.query.promptVersion !== change.promptVersion);
    if (mismatch) {
      delete cache.records[key];
      invalidatedKeys.push(key);
    } else keptKeys.push(key);
  }
  return { invalidatedKeys: invalidatedKeys.sort(), keptKeys: keptKeys.sort() };
}

export function buildSemanticCacheReport(cache: SemanticAiCache): { version: string; records: number; stats: SemanticAiCache["stats"]; hitRatio: number; nearDuplicateShare: number; notes: string[] } {
  const s = cache.stats;
  return {
    version: SEMANTIC_CACHE_VERSION,
    records: Object.keys(cache.records).length,
    stats: { ...s },
    hitRatio: s.requests ? Math.round(((s.exactHits + s.nearDuplicateReuses) / s.requests) * 10000) / 10000 : 0,
    nearDuplicateShare: s.exactHits + s.nearDuplicateReuses > 0 ? Math.round((s.nearDuplicateReuses / (s.exactHits + s.nearDuplicateReuses)) * 10000) / 10000 : 0,
    notes: ["Exact hits keyed by normalized input + rubric/model/prompt versions; rubric/prompt change invalidates and misses.", "Near-duplicate reuse only above conservative threshold within same versions, labelled with provenance and confidence penalty; cache savings reported."],
  };
}

// ---------------- Image handling / rights / hotlink policy (PRJ-6090) ----------------

export const IMAGE_HANDLING_POLICY = {
  version: IMAGE_POLICY_VERSION,
  decision: "No source/publisher images in v1 (owned/generated visuals only); proxied thumbnails only per-source with recorded permission/licence, size caps and purge path.",
  noSourceImagesDefault: true,
  hotlinkingAllowed: false,
  uiWorksWithoutSourceImages: true,
  visualSources: ["original_layouts", "owned_generated_graphics", "licensed_assets_with_record"],
  proxiedThumbnailRequirements: { sourcePermissionRecord: true, licenceRecord: true, maxWidthPx: 800, maxHeightPx: 800, maxBytes: 200_000, allowedFormats: ["webp", "jpeg", "png"], exifStripped: true, referrerPolicy: "no-referrer", purgePathTemplate: "DELETE /api/v1/admin/images/:assetId" },
  purgePath: "DELETE /api/v1/admin/images/:assetId",
  notes: ["Publisher images are not fetched/stored/hotlinked in v1; memes use original layouts/owned/licensed assets only.", "Any future proxied thumbnail requires explicit licence+permission record, caps and purge path."],
};

export function validateProxiedImageRequest(input: { sourceId: string; licenceRecordId?: string | null; sourcePermissionRecordId?: string | null; widthPx: number; heightPx: number; bytes: number; format: string }): { allowed: boolean; errors: string[]; purgePath: string | null; caps: typeof IMAGE_HANDLING_POLICY.proxiedThumbnailRequirements } {
  const rules = IMAGE_HANDLING_POLICY.proxiedThumbnailRequirements;
  const errors: string[] = [];
  if (!input.sourceId?.trim()) errors.push("sourceId_required");
  if (rules.licenceRecord && !input.licenceRecordId?.trim()) errors.push("licence_record_required");
  if (rules.sourcePermissionRecord && !input.sourcePermissionRecordId?.trim()) errors.push("source_permission_record_required");
  if (!Number.isFinite(input.widthPx) || input.widthPx <= 0 || input.widthPx > rules.maxWidthPx) errors.push(`width_exceeds_${rules.maxWidthPx}px`);
  if (!Number.isFinite(input.heightPx) || input.heightPx <= 0 || input.heightPx > rules.maxHeightPx) errors.push(`height_exceeds_${rules.maxHeightPx}px`);
  if (!Number.isFinite(input.bytes) || input.bytes <= 0 || input.bytes > rules.maxBytes) errors.push(`bytes_exceed_${rules.maxBytes}`);
  if (!rules.allowedFormats.includes(input.format.toLowerCase())) errors.push(`format_not_allowed:${input.format}`);
  return { allowed: errors.length === 0, errors, purgePath: errors.length === 0 ? IMAGE_HANDLING_POLICY.purgePath : null, caps: rules };
}
