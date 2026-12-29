# Per-article and per-cluster AI cost accounting (PRJ-5712)

- **Version:** `ai-cost-accounting-v1` (`packages/shared/src/aiCostAccounting.ts`).
- **API:** admin-scoped `POST /api/v1/admin/ai-cost/events`, `GET /api/v1/admin/ai-costs?day=YYYY-MM-DD`, `POST /api/v1/admin/ai-costs/reconcile` (`{day?, providerUsageUsd:{provider:usd}}`). Bundle exposure: `bundle.aiCost` (`events`, `calls`, `cacheHits`, `usd`, `savedUsd`).
- **Persistence:** migration `0035_ai_cost_events` table `ai_cost_events` (eventId, day, task, provider, model, storyId, clusterId, tokens, calls, cacheHit, usd, savedUsd, registryEntryId, promptVersion, payload); MemoryStore/D1Store save/list methods; duplicate `eventId` is idempotent.

## Events and dashboard (`createAiCostEvent`, `buildAiCostDashboard`)

`createAiCostEvent` normalizes task/provider/model, story/cluster IDs, tokens, calls, cache hit, USD and deterministic `aic_<hash>` eventId. Pricing uses `estimateCostUsd`/`priceForModel` from `agentCost.ts` when `usd` is not supplied; cache hits always cost `$0` and record theoretical model cost as `savedUsd` (cache hits count as saved). `buildAiCostDashboard` dedupes by eventId, filters to the UTC `day`, and reports totals (events, calls, cacheHits, tokens, usd, savedUsd, rankedStories, `costPerRankedStoryUsd`, cacheHitRate), plus `byTask`, `byProvider`, `byStory` and `byCluster` aggregates each with `costPerRankedStoryUsd`. No blended ranking score is produced.

## Budgets, alerts and degradation (`resolveAiCostPolicy`)

Default policy is $0 paid AI spend (`AI_SPEND_APPROVED !== "true"` or cap ≤ 0): any recorded USD is a **breached** state (`ai_budget_breached`, `degraded:true`, `degradedFlags:["ai_budget_breached:<day>","degrade:deterministic_core_ranking"]`, `degradeMode:"deterministic_core_ranking"`) rather than silent overspend. With approved positive cap, spend ≥ cap is breached/critical, spend ≥ cap × warningRatio (default 0.8, env `AI_COST_WARNING_RATIO`) is warning (`ai_budget_warning`), cache savings emit `info` `ai_cache_savings`. Budget breach triggers deterministic/headline-only degradation flags for the ranking pipeline.

## Reconciliation (`reconcileProviderUsage`)

Compares ledger USD per provider with provider-reported `providerUsageUsd`; reconciled when variance ≤ max($0.01, 5% of larger total) (overridable tolerance). Returns per-provider ledger/provider/variance/percent and `reconciled`; mismatches emit `provider_usage_variance` warning on the dashboard when usage is supplied.

## Limitations

- v1 production uses deterministic-core with $0 spend; simulated paid events/tests exercise accounting/budget behavior only.
- Provider dashboards remain the source of truth; reconciliation is only as current as supplied usage snapshots. No automated provider billing API pull (would require credentials/paid approval).
- Live shadow-sample load/latency verification remains external deployment work.

## Verification

`apps/api/test/ai-cost-feedback-datasets.test.ts` covers event normalization/cache savings, per-task/provider/story/cluster totals, cost per ranked story, $0 breach degradation, approved warning/breach thresholds, reconciliation pass/fail, admin endpoint auth/validation/idempotency, bundle `aiCost`, audit event and docs/changelog/migration contracts.
