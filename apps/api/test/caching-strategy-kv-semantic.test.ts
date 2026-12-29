import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  CACHE_STRATEGY_VERSION,
  CACHE_MATRIX,
  cachePolicyForSurface,
  isWithinStaleBound,
  computeResourceEtag,
  evaluateConditionalRequest,
  createEditionPointer,
  editionSnapshotEtag,
  simulateCacheTraffic,
  KV_CONFIG_VERSION,
  createKvConfigState,
  kvSet,
  kvGet,
  resolveKvRuntimeFlags,
  readEditionPointerFromKv,
  kvWriteBudgetReport,
  SEMANTIC_CACHE_VERSION,
  SEMANTIC_NEAR_DUPLICATE_THRESHOLD,
  createSemanticAiCache,
  computeExactAiCacheKey,
  storeSemanticAiResult,
  lookupSemanticAiResult,
  invalidateSemanticCacheForVersionChange,
  buildSemanticCacheReport,
  type SemanticCacheQuery,
  IMAGE_POLICY_VERSION,
  IMAGE_HANDLING_POLICY,
  validateProxiedImageRequest,
} from "@biaslens/shared";
import { createSandbox, SANDBOX_NOW_ISO } from "../src/sandbox";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const NOW = new Date(SANDBOX_NOW_ISO);

describe("Cache matrix, stale bounds and edition ETags (PRJ-6086, PRJ-6087)", () => {
  it("defines surface policies, overrides auth to no-store and invalidates via edition key swap", () => {
    expect(CACHE_STRATEGY_VERSION).toBe("cache-strategy-v1");
    expect(CACHE_MATRIX.map((r) => r.surface)).toEqual(["static_assets", "ranking_snapshot", "feed_api", "article_source_pages", "api_public_config", "api_authorised", "mcp", "kv_pointers_flags"]);
    expect(cachePolicyForSurface("static_assets")).toMatchObject({ cacheControl: "public, max-age=31536000, immutable", visibility: "public" });
    const ranking = cachePolicyForSurface("ranking_snapshot", { editionId: "ed2026-12-28-01" });
    expect(ranking).toMatchObject({ editionKeyed: true, cacheControl: "public, max-age=30, stale-while-revalidate=60", staleBoundSeconds: 90 });
    expect(ranking.keyTemplate).toContain("ed2026-12-28-01");
    const auth = cachePolicyForSurface("feed_api", { authorized: true, editionId: "ed1" });
    expect(auth).toMatchObject({ visibility: "private", cacheControl: "private, no-store", ttlSeconds: 0 });
    expect(auth.vary).toContain("Authorization");
    expect(cachePolicyForSurface("mcp")).toMatchObject({ cacheControl: "private, no-store" });
    expect(isWithinStaleBound(90, "ranking_snapshot")).toBe(true);
    expect(isWithinStaleBound(91, "ranking_snapshot")).toBe(false);
    expect(isWithinStaleBound(-1, "feed_api")).toBe(false);
    expect(isWithinStaleBound(180, "article_source_pages")).toBe(true);

    const pointer = createEditionPointer("ed_old", "ed_new", NOW);
    expect(pointer).toEqual({ version: CACHE_STRATEGY_VERSION, currentEditionId: "ed_new", previousEditionId: "ed_old", swappedAt: NOW.toISOString() });
    const oldEtag = editionSnapshotEtag({ ...pointer, currentEditionId: "ed_old" }, { items: [1, 2] });
    const newEtag = editionSnapshotEtag(pointer, { items: [1, 2] });
    expect(oldEtag).toMatch(/^"[a-f0-9]{32}"$/);
    expect(newEtag).not.toBe(oldEtag);
    expect(() => createEditionPointer("", "x")).toThrow(/edition ids are required/);
    const newDataEtag = editionSnapshotEtag(pointer, { items: [1, 2, 3] });
    expect(newDataEtag).not.toBe(newEtag);
    const weak = computeResourceEtag({ resourceKey: "r", payload: { a: 1 }, weak: true });
    expect(weak).toMatch(/^W\/"[a-f0-9]{32}"$/);

    const notMod = evaluateConditionalRequest({ etag: newEtag, ifNoneMatch: `"other", ${newEtag}` });
    expect(notMod).toEqual({ status: 304, headers: { ETag: newEtag, Vary: "Accept-Encoding, Authorization" }, body: "empty" });
    expect(evaluateConditionalRequest({ etag: newEtag, ifNoneMatch: weak })).toMatchObject({ status: 200, body: "full" });
    expect(evaluateConditionalRequest({ etag: weak, ifNoneMatch: weak }).status).toBe(304);
    expect(evaluateConditionalRequest({ etag: newEtag, ifNoneMatch: "*" }).status).toBe(304);
    expect(evaluateConditionalRequest({ etag: newEtag }).status).toBe(200);

    const traffic = simulateCacheTraffic([
      { surface: "feed_api", cacheHit: true, originFetch: false },
      { surface: "feed_api", cacheHit: true, originFetch: false },
      { surface: "feed_api", cacheHit: false, originFetch: true },
      { surface: "static_assets", cacheHit: true, originFetch: false },
    ]);
    expect(traffic).toMatchObject({ version: CACHE_STRATEGY_VERSION, totalRequests: 4, cacheHits: 3, originRequests: 1, hitRatio: 0.75, originRatio: 0.25 });
    expect(traffic.bySurface.feed_api).toEqual({ requests: 3, hits: 2, originRequests: 1, hitRatio: 0.6667 });
    expect(traffic.bySurface.static_assets.hitRatio).toBe(1);
    expect(simulateCacheTraffic([]).hitRatio).toBe(0);
  });

  it("maintains HTTP semantics in API: 304 unchanged feed, private no-store authorised responses, changed data changes ETag", async () => {
    const sandbox = await createSandbox({ now: () => NOW });
    const feed = await sandbox.req("GET", "/api/v1/feed?preset=meme-hunt");
    expect(feed.status).toBe(200);
    const etag = feed.headers.get("etag")!;
    expect(etag).toMatch(/^"[a-f0-9]{32}"$/);
    expect(feed.headers.get("cache-control")).toContain("public, max-age=30");
    expect(feed.headers.get("cache-control")).toContain("stale-while-revalidate=60");
    const unchanged = await sandbox.req("GET", "/api/v1/feed?preset=meme-hunt", { headers: { "If-None-Match": etag } });
    expect(unchanged.status).toBe(304);
    expect(unchanged.headers.get("etag")).toBe(etag);
    // Authorised response: private, no-store.
    const authorised = await sandbox.req("GET", "/api/v1/claims/mine", { key: sandbox.keys.agent });
    expect(authorised.status).toBe(200);
    expect(authorised.headers.get("cache-control")).toBe("private, no-store");
    // Different resource/data/edition yields a different ETag.
    const otherQuery = await sandbox.req("GET", "/api/v1/feed?preset=balanced");
    expect(otherQuery.headers.get("etag")).not.toBe(etag);
    const strategy = await sandbox.req("GET", "/api/v1/cache/strategy");
    expect(strategy.status).toBe(200);
    expect(strategy.json).toMatchObject({ version: CACHE_STRATEGY_VERSION, http: { editionKeyedSurfaces: ["ranking_snapshot", "feed_api"] }, kv: { version: KV_CONFIG_VERSION }, semanticCache: { version: SEMANTIC_CACHE_VERSION }, imagePolicy: { version: IMAGE_POLICY_VERSION }, endpoint: "GET /api/v1/cache/strategy" });
    expect(strategy.json.matrix).toHaveLength(8);
  });
});

describe("KV hot config, flags, pointers and write budget (PRJ-6088)", () => {
  it("flips source/AI flags without deploy, tolerates stale values/pointers and enforces write budget", () => {
    expect(KV_CONFIG_VERSION).toBe("kv-config-v1");
    let state = createKvConfigState({ maxWritesPerMinute: 2, staleToleranceSeconds: 3600 });
    const first = kvSet(state, { key: "flag:disable_source:bbc-news", value: true, actor: "oncall", reason: "feed poisoned", now: NOW, ttlSeconds: 60 });
    expect(first.ok).toBe(true);
    expect(first.record).toMatchObject({ key: "flag:disable_source:bbc-news", value: true, version: 1, updatedAt: NOW.toISOString(), expiresAt: new Date(NOW.getTime() + 60_000).toISOString(), updatedBy: "oncall", reason: "feed poisoned" });
    state = first.state;
    const second = kvSet(state, { key: "flag:disable_ai_task:summarisation", value: true, actor: "oncall", reason: "provider outage", now: NOW, ttlSeconds: 300 });
    expect(second.ok).toBe(true);
    state = second.state;
    expect(state.writeLog).toHaveLength(2);
    const third = kvSet(state, { key: "kill_switch:ranking", value: true, actor: "oncall", reason: "incident", now: NOW, ttlSeconds: 300 });
    expect(third).toMatchObject({ ok: false, error: "kv_write_rate_budget_exceeded", record: null });
    expect(kvWriteBudgetReport(state, NOW)).toMatchObject({ maxWritesPerMinute: 2, usedLastMinute: 2, remaining: 0, withinBudget: true });
    expect(kvSet(state, { key: " ", value: 1, actor: "a", reason: "abc", now: NOW })).toMatchObject({ ok: false, error: "key_required" });
    expect(kvSet(state, { key: "k", value: 1, actor: " ", reason: "abc", now: NOW })).toMatchObject({ ok: false, error: "actor_required" });
    expect(kvSet(state, { key: "k", value: 1, actor: "a", reason: "x", now: NOW })).toMatchObject({ ok: false, error: "reason_required" });
    // Stale reads tolerated within tolerance (before later update).
    const beforeUpdate = state;
    let flags = resolveKvRuntimeFlags(beforeUpdate, new Date(NOW.getTime() + 120_000));
    expect(flags).toMatchObject({ version: KV_CONFIG_VERSION, disabledAiTasks: ["summarisation"], disabledSources: ["bbc-news"] });
    expect(flags.staleKeys).toContain("flag:disable_source:bbc-news");
    const staleGet = kvGet(beforeUpdate, "flag:disable_source:bbc-news", new Date(NOW.getTime() + 70_000));
    expect(staleGet).toMatchObject({ hit: true, stale: true, expired: true, source: "stale_kv", version: 1 });
    const tooStale = kvGet(beforeUpdate, "flag:disable_source:bbc-news", new Date(NOW.getTime() + 5000_000));
    expect(tooStale).toMatchObject({ hit: false, stale: true, expired: true, source: "default_fallback", reason: "expired_beyond_stale_tolerance" });
    // Update existing key increments version; after minute window budget resets.
    const later = new Date(NOW.getTime() + 61_000);
    const update = kvSet(state, { key: "flag:disable_source:bbc-news", value: false, actor: "oncall", reason: "feed fixed", now: later, ttlSeconds: 60 });
    expect(update.ok).toBe(true);
    expect(update.record?.version).toBe(2);
    state = update.state;

    // Edition pointer: fresh vs stale tolerated vs missing fallback.
    let ptrState = createKvConfigState({ staleToleranceSeconds: 3600 });
    ptrState = kvSet(ptrState, { key: "edition:pointer", value: { editionId: "ed_2026_12_28_01" }, actor: "cron", reason: "edition publish", now: NOW, ttlSeconds: 60 }).state;
    expect(readEditionPointerFromKv(ptrState, "edition:pointer", NOW)).toEqual({ editionId: "ed_2026_12_28_01", stale: false, source: "kv", safeFallback: "edition_pointer", reason: null });
    expect(readEditionPointerFromKv(ptrState, "edition:pointer", new Date(NOW.getTime() + 120_000))).toMatchObject({ editionId: "ed_2026_12_28_01", stale: true, source: "stale_kv", safeFallback: "last_known_edition_stale", reason: "pointer_expired_within_tolerance" });
    expect(readEditionPointerFromKv(ptrState, "edition:pointer", new Date(NOW.getTime() + 5000_000))).toMatchObject({ editionId: null, stale: true, source: "default_fallback", safeFallback: "headline_only_no_pointer" });
    expect(readEditionPointerFromKv(ptrState, "missing:key", NOW)).toMatchObject({ editionId: null, source: "default_fallback", safeFallback: "headline_only_no_pointer" });
    // Kill switch flags resolved.
    const killState = kvSet(ptrState, { key: "kill_switch:ranking", value: true, actor: "oncall", reason: "incident", now: NOW, ttlSeconds: 300 }).state;
    expect(resolveKvRuntimeFlags(killState, NOW).killSwitches).toEqual(["ranking"]);
  });
});

describe("Semantic/result caching for AI scores and summaries (PRJ-6097)", () => {
  const longInput = Array.from({ length: 25 }, (_, i) => `term${i}`).join(" ");
  const nearInput = Array.from({ length: 25 }, (_, i) => (i === 24 ? "different" : `term${i}`)).join(" ");
  const q = (over: Partial<SemanticCacheQuery> = {}): SemanticCacheQuery => ({ task: "bias_scoring", inputText: "Council approves river plan today", rubricVersion: "rubric-v1", modelVersion: "model-v1", promptVersion: "prompt-v1", provider: "deterministic-core", ...over });

  it("hits exact cache, misses on rubric changes, labels near-duplicate reuse with confidence penalty and reports savings", () => {
    expect(SEMANTIC_CACHE_VERSION).toBe("semantic-ai-cache-v1");
    expect(SEMANTIC_NEAR_DUPLICATE_THRESHOLD).toBe(0.92);
    const cache = createSemanticAiCache();
    const query = q({ inputText: longInput });
    expect(computeExactAiCacheKey(query)).toMatch(/^aicache_[a-z0-9]{16}$/);
    const miss = lookupSemanticAiResult(cache, query, { savedUsdPerCall: 0.02 });
    expect(miss).toMatchObject({ hit: false, mode: "miss", output: null, confidence: null, savedUsd: 0 });
    expect(miss.stats).toMatchObject({ requests: 1, misses: 1, exactHits: 0, nearDuplicateReuses: 0 });
    const stored = storeSemanticAiResult(cache, query, { score: 12, label: "centre" }, 0.9, NOW);
    expect(stored).toMatchObject({ cacheKey: expect.stringMatching(/^aicache_/), confidence: 0.9, provenance: { version: SEMANTIC_CACHE_VERSION, rubricVersion: "rubric-v1", modelVersion: "model-v1", promptVersion: "prompt-v1" } });
    const exact = lookupSemanticAiResult(cache, q({ inputText: `  ${longInput.toUpperCase()}!! ` }), { savedUsdPerCall: 0.02 });
    expect(exact).toMatchObject({ hit: true, mode: "exact", output: { score: 12, label: "centre" }, confidence: 0.9, confidencePenalty: 0, labelledNearDuplicateReuse: false, savedUsd: 0.02 });
    expect(exact.provenance).toMatchObject({ label: "exact_cache_hit", similarity: 1 });
    expect(exact.stats).toMatchObject({ requests: 2, exactHits: 1, misses: 1, estimatedSavedUsd: 0.02 });

    const near = lookupSemanticAiResult(cache, q({ inputText: nearInput }), { savedUsdPerCall: 0.02 });
    expect(near).toMatchObject({ hit: true, mode: "near_duplicate", output: { score: 12, label: "centre" }, confidence: 0.75, confidencePenalty: 0.15, labelledNearDuplicateReuse: true, savedUsd: 0.02 });
    expect(near.provenance).toMatchObject({ label: "near_duplicate_reuse", versions: { rubricVersion: "rubric-v1", modelVersion: "model-v1", promptVersion: "prompt-v1" } });
    expect(near.provenance!.similarity).toBeGreaterThanOrEqual(0.92);
    const nearBlocked = lookupSemanticAiResult(cache, q({ inputText: nearInput }), { allowNearDuplicate: false });
    expect(nearBlocked).toMatchObject({ hit: false, mode: "miss" });

    // Rubric/model/prompt version misses exact + near duplicate reuse.
    const rubricChange = lookupSemanticAiResult(cache, q({ inputText: longInput, rubricVersion: "rubric-v2" }), { savedUsdPerCall: 0.02 });
    expect(rubricChange).toMatchObject({ hit: false, mode: "miss" });
    expect(computeExactAiCacheKey(q({ rubricVersion: "rubric-v2" }))).not.toBe(computeExactAiCacheKey(q()));
    expect(lookupSemanticAiResult(cache, q({ inputText: longInput, promptVersion: "prompt-v2" })).mode).toBe("miss");
    const inv = invalidateSemanticCacheForVersionChange(cache, { rubricVersion: "rubric-v2" });
    expect(inv.invalidatedKeys).toHaveLength(1);
    expect(inv.keptKeys).toEqual([]);
    expect(lookupSemanticAiResult(cache, q({ inputText: longInput })).mode).toBe("miss");
    const report = buildSemanticCacheReport(cache);
    expect(report).toMatchObject({ version: SEMANTIC_CACHE_VERSION, records: 0 });
    expect(report.stats.requests).toBeGreaterThanOrEqual(7);
    expect(report.notes.join(" ")).toContain("Near-duplicate reuse only above conservative threshold");
  });
});

describe("Image handling / rights / hotlink policy (PRJ-6090)", () => {
  it("defaults to no source images/hotlinks, works without images and validates licensed proxied thumbnails", () => {
    expect(IMAGE_POLICY_VERSION).toBe("image-handling-policy-v1");
    expect(IMAGE_HANDLING_POLICY).toMatchObject({ noSourceImagesDefault: true, hotlinkingAllowed: false, uiWorksWithoutSourceImages: true });
    expect(IMAGE_HANDLING_POLICY.visualSources).toEqual(["original_layouts", "owned_generated_graphics", "licensed_assets_with_record"]);
    expect(IMAGE_HANDLING_POLICY.proxiedThumbnailRequirements).toMatchObject({ maxWidthPx: 800, maxHeightPx: 800, maxBytes: 200000, allowedFormats: ["webp", "jpeg", "png"], exifStripped: true, referrerPolicy: "no-referrer" });
    const ok = validateProxiedImageRequest({ sourceId: "licensed-wire", licenceRecordId: "lic_1", sourcePermissionRecordId: "perm_1", widthPx: 640, heightPx: 480, bytes: 120000, format: "webp" });
    expect(ok).toMatchObject({ allowed: true, errors: [], purgePath: "DELETE /api/v1/admin/images/:assetId" });
    const noLicence = validateProxiedImageRequest({ sourceId: "wire", widthPx: 640, heightPx: 480, bytes: 1000, format: "jpeg" });
    expect(noLicence.allowed).toBe(false);
    expect(noLicence.errors).toEqual(expect.arrayContaining(["licence_record_required", "source_permission_record_required"]));
    expect(noLicence.purgePath).toBeNull();
    const tooBig = validateProxiedImageRequest({ sourceId: "wire", licenceRecordId: "l", sourcePermissionRecordId: "p", widthPx: 900, heightPx: 900, bytes: 300000, format: "gif" });
    expect(tooBig.allowed).toBe(false);
    expect(tooBig.errors).toEqual(expect.arrayContaining(["width_exceeds_800px", "height_exceeds_800px", "bytes_exceed_200000", "format_not_allowed:gif"]));
    expect(validateProxiedImageRequest({ sourceId: "", licenceRecordId: "l", sourcePermissionRecordId: "p", widthPx: 100, heightPx: 100, bytes: 1000, format: "webp" }).errors).toContain("sourceId_required");
  });
});

describe("Caching docs/changelog contract", () => {
  it("documents matrix, ETag/KV/semantic/image policy and exposes strategy endpoint", () => {
    const doc = readFileSync(path.join(root, "docs/ops/CACHING_KV_SEMANTIC_IMAGE_POLICY.md"), "utf8");
    for (const term of ["PRJ-6086", "PRJ-6087", "PRJ-6088", "PRJ-6090", "PRJ-6097", "cache-strategy-v1", "kv-config-v1", "semantic-ai-cache-v1", "image-handling-policy-v1", "GET /api/v1/cache/strategy", "CACHE_MATRIX", "cachePolicyForSurface", "computeResourceEtag", "evaluateConditionalRequest", "createEditionPointer", "simulateCacheTraffic", "createKvConfigState", "kvSet", "resolveKvRuntimeFlags", "readEditionPointerFromKv", "kvWriteBudgetReport", "computeExactAiCacheKey", "lookupSemanticAiResult", "near_duplicate_reuse", "invalidateSemanticCacheForVersionChange", "IMAGE_HANDLING_POLICY", "validateProxiedImageRequest", "Limitations"]) expect(doc).toContain(term);
    const imageDoc = readFileSync(path.join(root, "docs/architecture/IMAGE_HANDLING_POLICY.md"), "utf8");
    for (const term of ["PRJ-6090", "image-handling-policy-v1", "no publisher/source images", "hotlinking", "800", "200 KB", "DELETE /api/v1/admin/images/:assetId", "Limitations"]) expect(imageDoc).toContain(term);
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    for (const term of ["PRJ-6086", "PRJ-6087", "PRJ-6088", "PRJ-6090", "PRJ-6097", "cache-strategy-v1", "kv-config-v1", "semantic-ai-cache-v1", "image-handling-policy-v1", "CACHING_KV_SEMANTIC_IMAGE_POLICY.md", "IMAGE_HANDLING_POLICY.md"]) expect(changelog).toContain(term);
  });
});
