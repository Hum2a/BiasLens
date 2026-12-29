# Pipeline backpressure, fetch/D1 costs, unit economics and abuse controls (PRJ-6085, PRJ-6101, PRJ-6102, PRJ-6105, PRJ-6112)

- **Versions:** `pipeline-backpressure-v1`, `fetch-cost-v1`, `d1-cost-v1`, `unit-economics-v1`, `abuse-controls-v1` (`packages/shared/src/scalingOps.ts`, `abuseControls.ts`).
- **Exposure:** `GET /api/v1/scaling/policy`; offline/deterministic/$0.

## Backpressure, concurrency & provider quotas (PRJ-6085)

`resolveBackpressurePolicy(env)` configures per-stage concurrency (`fetch 4`, `ai 2`, `db 2`), `maxQueueDepth 100`, shed thresholds (`shedBackfillAt 60`, `shedFreshAt 85`), queue-age bound 300s, priority order `breaking > fresh > backfill`, and token buckets for source (`capacity 10`, refill .5/s) and provider (`capacity 20`, refill .33/s), all env-overridable/clamped. `simulateBackpressure` runs a deterministic discrete-time scheduler with `ProviderTokenBucket` consuming source+provider tokens only when both allow, stage concurrency, queue-depth shedding (backfill first), threshold shedding, and backfill yield (backfill deferred whenever higher-priority work queued). Simulation reports completed/shed, max queue age, max concurrency per stage, quota-denied count, zero quota breaches, provider remaining and `health` (`queueDepth`, `active`, `degraded`, `degradedModes`, `shedding`). Tests cover bounded queue age, no quota breach, backfill yields to fresh and degradation visible in health.

## Fetch / Workers request-subrequest cost benchmark (PRJ-6101)

`benchmarkFetchCosts({sources,cadenceMinutes,unchangedRatio,conditionalGetSupportRatio,newArticlesPerSourcePerDay,perArticleExternalCalls})` computes daily polls, conditional 304 polls, full-payload polls, 304 ratio, new articles/day, requests/subrequests per day, per 1k articles and per new article, monthly Workers requests and quota %, payload polls avoided %. Notes: conditional GETs make unchanged sources mostly 304; per-article external calls should stay 0 (`subrequestsPer1kArticles` rises if added).

## D1 rows read/written/storage forecast (PRJ-6102)

`estimateD1PipelineCosts` takes daily queries (`name`, `stage`, calls, rows read/written per call, hot/budget) and returns per-stage rows read/write, per-query budget status, totals, storage bytes now/monthly growth and 12-month forecast. Raw payload bytes in D1 is flagged as violation (`raw_payload_in_d1`) — payloads belong in R2; hot query budgets and chatty queries surface in `budgetViolations`. Notes document storage growth drivers (articles/clusters/audit rollups).

## Unit economics & scale triggers (PRJ-6105)

`buildUnitEconomicsReport` reports cost/requests/rows per 1k fetched/scored articles, daily users, search and MCP calls; quota usage %, status (`ok`/`optimise` at 70% / `upgrade_or_exit` at 90% or any paid AI spend beyond $0), and a trigger table naming owner (`Humza (BiasLens owner)`), optimisation action, paid-upgrade trigger and architecture exit trigger per resource (Workers, D1 reads/writes/storage, paid AI). Forecast review cadence is monthly with `reviewedAt`/`nextReviewDue`; $0 paid spend policy enforced.

## Layered rate limiting, WAF/bot controls & quotas (PRJ-6112)

`resolveAbuseControlPolicy` publishes layered rules (`web_read 120/min`, `search 30/min`, `mcp 60/min`, `meme_handoff 10/min`, `claims 30/min`, `feedback 20/min`), layers IP+key/client, separate namespaces (`mcp` separate from `web`), WAF managed rules/bot-fight/Turnstile triggers, and structured 429 (`code RATE_LIMITED`, `Retry-After`, `X-RateLimit-*` headers/problem fields). `LayeredRateLimiter.evaluate` atomically checks layers and returns 429 with retry-after + problem details when any layer exhausts. `evaluateWafBotControl` allows clean traffic, challenges suspicious bots/scores (Turnstile when human abuse), blocks high-suspicion/admin abuse. `simulateAbuseScenario`/`buildLimitEventsDashboard` show normal requests remain allowed while abuse triggers 429s, MCP quota isolated from web, and limit events dashboarded by layer/route/namespace. Existing API `rateLimit` middleware already emits 429 + Retry-After for per-agent/IP buckets; Cloudflare WAF rules/Turnstile deployment remains operator dashboard step.

## Limitations

- Cloudflare WAF/Turnstile rules and live queue/backpressure deployment require account credentials; simulations are offline deterministic.
- Fetch/D1/unit-economics reports are models based on supplied inputs/fixtures; live Cloudflare analytics export remains external.
