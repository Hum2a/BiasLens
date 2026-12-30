# Model registry, task routing, reproducible cache and outage fallbacks (PRJ-5711, PRJ-5716, PRJ-5717)

- **Versions:** `model-registry-v1`, `reproducibility-cache-v1`, `fallback-ladder-v1`, `intelligence-backfill-queue-v1` (`packages/shared/src/modelRegistry.ts`).
- **Exposure:** `GET /api/v1/model-registry` and MCP tool `get_model_registry` return registry entries, default routes, routing validation, provenance rules and fallback ladders (ETag/304 cached).
- **Cost policy:** production v1 routes only to `deterministic-core` entries with zero cost rates. `clustering-qwen3-embedding` is listed as `disabled` until it is approved (ADR 0010). No paid AI/API calls are made or enabled ($0); any future paid entry requires explicit approval, registration and a reviewed routing change.

## Registry and routing (`buildModelRegistry`, `validateRoutingTable`, `applyRoutingChange`)

Registry entries carry: `entryId`, `task`, `provider`, `model`, `promptVersion`, `parameters` (`temperature`, `seed`, optional `topP`/`maxTokens`), `costRates` (`inputPer1kUsd`, `outputPer1kUsd`), `evalScores` (`metric`, `value`, `gate`, `dataset`), `rolloutState` (`active|shadow|canary|disabled|retired`), `registryVersion` and notes. Default active entries: `bias-scoring-core-v1`, `clustering-core-v1`, `verification-core-v1`, `summarisation-core-v1`, `meme-safety-core-v1`.

Default task routes (`DEFAULT_TASK_ROUTES`) map each task to `primaryEntryId`, `fallbackEntryIds` and `queueForReplayOnFallback`. `validateRoutingTable` rejects `UNREGISTERED_ROUTE_ENTRY`, `ROUTE_ENTRY_TASK_MISMATCH`, `ROUTE_ENTRY_INACTIVE`, `UNROUTED_TASK` and `DUPLICATE_ENTRY_ID`. **Routing change without a registry entry is impossible:** `applyRoutingChange(routes, {task, entryId, reason}, registry, now)` returns `{ok:false, error}` for unknown, mismatched or inactive entries; a valid change moves the previous primary into the fallback list for that task only and emits an audit event with timestamp/reason/registry version.

## Provenance and reproducible cache (`stampModelProvenance`, `computeCacheKey`, `invalidateCacheForEntryChange`)

Every task output is stamped with `ModelOutputProvenance`: `registryVersion`, `entryId`, `task`, `provider`, `model`, `promptVersion`, `parameters`, `inputHash`, `timestamp` and `confidence` (clamped 0–1). `computeCacheKey` hashes registry version, entry, task, model, prompt version, parameters and canonicalised input; `createReproducibilityCache` stores outputs/provenance/output hash with hit counts. Repeat runs with the same input and registry entry return the identical cached output/provenance with `cacheHit:true` and do not re-execute the handler.

On registry entry changes, `invalidateCacheForEntryChange(previous, next)` compares prompt/model/provider/parameters/rollout/task/entry and invalidates **only records for the affected task+entry**, leaving unrelated tasks cached. Prompt changes also produce a new cache key, so new outputs carry the new prompt version. Current limits: cache is an in-process deterministic store (no shared KV/D1 persistence yet); bounded-large caches/eviction are follow-up work.

## Outage fallback ladder and recovery (`ProviderCircuitBreaker`, `runIntelligenceTask`, `recoverBackfillQueue`)

`runIntelligenceTask` resolves the task route ladder `[primary, ...fallbacks]`:

1. **Cache first:** a hit serves without invoking providers.
2. **Ladder attempts:** each entry uses its registered executor; provider failures increment `ProviderCircuitBreaker` (default threshold 2 failures, 30s reset, half-open probe after reset). Open circuits are skipped and flagged `circuit_open:<provider>`.
3. **Fallback serving:** if the primary fails and a fallback entry succeeds, the task still serves (`served:true`, `source:"fallback"`, `degraded:true`, `degradedFlags` containing `fallback_used:<task>:<entryId>` and `queued_backfill:<jobId>`), with provenance stamped for the fallback entry. Primary-output caching is skipped for fallback serves so recovery refreshes it.
4. **Queue-and-retry:** when `queueForReplayOnFallback` is enabled, `enqueueBackfillJob` appends a deduplicated `PendingIntelligenceJob` keyed by task+input hash+primary entry; repeated outages do not duplicate jobs.
5. **All providers failed:** returns `served:false` with `degradedFlags` including `all_providers_failed:<task>` (ingestion continues with deterministic/headline-only ranking instead of blocking).

Recovery: after the provider health check/circuit reset, `recoverBackfillQueue({queue, cache, registry, execute, circuit, now})` processes queued jobs in order with idempotency-key deduplication (duplicate entries mark `status:"duplicate"`), caches the primary result, marks jobs `completed` with output hash/attempt count, and skips already-completed jobs on re-run. Failures stay queued with incremented attempts. ## Limitations

Queue/cache state is in-memory in tests (not yet wired to a persistent D1/Queue table); circuit state is per-process; shadow and canary runs exist for topics only (`docs/ops/MODEL_ROLLOUT.md`), and real provider outage drills remain external deployment follow-ups.

## Verification

`apps/api/test/model-registry-routing-reproducibility.test.ts` covers registry shape/policy, routing validation/rejection/audit, provenance stamps/canonical hashing, repeat-run cache hits, per-task prompt invalidation, circuit breaker threshold/open/half-open, fallback degraded flags, queued dedupe, recovery without duplicates, all-provider-failure and missing-route behaviour, REST ETag/304, MCP `get_model_registry`, and docs/changelog contracts.
