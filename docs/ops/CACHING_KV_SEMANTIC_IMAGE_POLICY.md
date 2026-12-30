# Cache strategy matrix, HTTP ETags, KV config/flags, semantic AI cache and image handling (PRJ-6086, PRJ-6087, PRJ-6088, PRJ-6090, PRJ-6097)

> **How it works today** is in [ADR 0013](../adr/0013-caching.md). This page describes a policy, and KV and the semantic AI cache in it are not in use.

- **Versions:** `cache-strategy-v1`, `kv-config-v1`, `semantic-ai-cache-v1`, `image-handling-policy-v1` (`packages/shared/src/cachingStrategy.ts`).
- **Exposure:** `GET /api/v1/cache/strategy` returns matrix, HTTP/KV/semantic/image policies. Offline/deterministic, $0.

## Cache matrix by surface (PRJ-6086)

`CACHE_MATRIX` defines per-surface policy:
- `static_assets`: `public, max-age=31536000, immutable`, content-hash keyed.
- `ranking_snapshot` / `feed_api`: `public, max-age=30, stale-while-revalidate=60`, **edition-keyed** (`snapshot:{editionId}:...`/`feed:{editionId}:...`), stale bound 90s, invalidation via edition pointer swap (key-prefix change, no purge storm).
- `article_source_pages`: short SWR `max-age=60, stale-while-revalidate=120`, stale bound 180s.
- `api_public_config`: `max-age=300, stale-while-revalidate=600`.
- `api_authorised` / `mcp`: `private, no-store`, Vary `Authorization` — never cached in shared cache.
- `kv_pointers_flags`: internal KV only for pointers/flags/health summaries, never content cache.
`cachePolicyForSurface(surface,{authorized,editionId})` overrides authorised requests to private/no-store and substitutes editionId in key templates; `isWithinStaleBound` enforces stale bounds; `simulateCacheTraffic` measures hit ratio and origin requests (overall/per surface).

## HTTP ETags and conditional responses (PRJ-6087)

`computeResourceEtag({resourceKey,payload,editionId?,weak?})` emits strong ETags (`"<32hex>"`) or weak (`W/"..."`); `editionSnapshotEtag(pointer,snapshot)` changes whenever `createEditionPointer` swaps editions. `evaluateConditionalRequest` returns `304`/empty body with ETag+Vary on matching `If-None-Match` (including multicast lists/weak comparison), else `200` + Cache-Control. Existing API `sendCached` implements ETag/304/Cache-Control/SWR on public GETs and middleware forces `private, no-store` when `Authorization` is present; CI header tests cover unchanged feed 304, authorised private/no-store, and changed snapshot/edition ETags.

## KV hot config, kill switches, pointers and write budget (PRJ-6088)

`createKvConfigState`, `kvSet`, `kvGet`, `resolveKvRuntimeFlags`, `readEditionPointerFromKv`, `kvWriteBudgetReport` model the KV contract (Cloudflare KV binding/provisioning remains operator deployment step because namespace IDs/credentials are external):
- keys `flag:disable_source:<sourceId>`, `flag:disable_ai_task:<task>`, `kill_switch:<name>`, `edition:pointer`; values versioned (`version++`), `updatedAt`, TTL/`expiresAt`, `updatedBy`, `reason`.
- `kvSet` requires actor+reason, rejects >`maxWritesPerMinute` (default 60) with `kv_write_rate_budget_exceeded`, appends write log (audit in D1/WORM by caller); `kvWriteBudgetReport` reports used/remaining/withinBudget.
- `kvGet` tolerates expired records within `staleToleranceSeconds` (default 3600) as `source:"stale_kv"` and falls back to defaults beyond tolerance (`source:"default_fallback"`). `resolveKvRuntimeFlags` flips source/AI kill switches without deploy (stale keys flagged); `readEditionPointerFromKv` tolerates stale pointer safely (`last_known_edition_stale`) or falls back to headline-only without pointer (`headline_only_no_pointer`).
- Eventual consistency: stale values acceptable up to tolerance; writes within budget; no secrets stored.

## Semantic/result caching for AI scores & summaries (PRJ-6097)

`createSemanticAiCache` + `computeExactAiCacheKey` key exact hits by normalized input + task + rubric/model/prompt version + provider. `lookupSemanticAiResult`: exact hit returns identical output with provenance (`label:"exact_cache_hit"`); rubric/model/prompt change produces a miss until new results stored (`invalidateSemanticCacheForVersionChange` removes mismatched records). Near-duplicate reuse only allowed within same task+versions and similarity >= threshold (default 0.92), returns `mode:"near_duplicate"`, `labelledNearDuplicateReuse:true`, `provenance.label:"near_duplicate_reuse"` with similarity and `confidencePenalty:0.15`. Stats/report (`buildSemanticCacheReport`) report requests, exact hits, near-duplicate reuses, misses, hit ratio, near-duplicate share and estimated saved USD.

## Image/thumbnail handling policy (PRJ-6090)

`IMAGE_HANDLING_POLICY` records decision **A + C-only-per-licensed-source**: v1 never fetches/stores/hotlinks publisher images; UI works without source images (original layouts/owned/licensed assets only). Any future proxied thumbnail requires recorded source permission + licence record, formats webp/jpeg/png, caps 800×800 px and 200 KB, EXIF stripping, referrer `no-referrer`, and purge path `DELETE /api/v1/admin/images/:assetId`. `validateProxiedImageRequest` rejects missing permission/licence, oversized dimensions/bytes or disallowed formats. Full rationale/caps in `docs/architecture/IMAGE_HANDLING_POLICY.md`.

## Limitations

- Cloudflare KV binding/namespace creation, D1 write-audit mirroring, Cloudflare Cache API/CDN rules and actual asset purge handler require Cloudflare account credentials/deployment (not provisioned locally).
- Cache metrics simulation uses synthetic traffic logs; real staging hit-ratio/origin dashboards require live deployment telemetry.
- Semantic near-duplicate matching uses token Jaccard, not embeddings; conservative threshold/labels documented.
