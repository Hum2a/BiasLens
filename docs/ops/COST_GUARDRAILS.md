# Cost guardrails, budgets and free-tier alert thresholds

- **Tickets:** PRJ-6099, PRJ-6100 (Humza decision 2026-12-28: **$0 paid spend**), PRJ-6098
- **Status:** v1 policy; stable v1 has no paid add-ons and no paid AI.

## Hard rules

1. **$0 spend:** Cloudflare Workers, D1, R2, Queues, Cron and Static Assets must stay within free allowances. No Workers Paid, no paid Queues, no Vectorize/paid AI, no paid search/news APIs, no paid error tracking.
2. **Paid AI hard-blocked in code:** `resolveAiSpendPolicy(env)` returns `paidAiAllowed: false, capUsdPerDay: 0` unless BOTH `AI_SPEND_APPROVED=true` and `AI_SPEND_CAP_USD>0` are set by operator after a written estimate + Humza approval. `AiSpendCircuitBreaker` enforces per-task and daily caps and resets daily. v1 deterministic scoring does not call any paid AI (`AI_FEATURES_ENABLED_V1=false`).
3. **Any new paid feature/resource:** stop, write estimate in a ticket, ask Humza; only enable after explicit approval. Default answer is no.

## Free-tier budget assumptions (verify in Cloudflare dashboard before deploying)

| Service | Free allowance (2026) | v1 guardrail / trigger |
| --- | --- | --- |
| Workers requests | 100k/day | alert 50k/80k/95k; cache `/feed` at edge (`max-age=30, stale-while-revalidate=60`); skip unchanged feeds via ETag/304 |
| D1 rows read | 5M/day | cache feed/cluster reads; no per-request full table scans at scale; alert 50/80/95% |
| D1 rows written | 100k/day | batch ingestion writes; dedupe before insert; ingest ≤ ~2k new items/day |
| D1 storage | 5 GB | retention sweeps (raw 30d, articles 180d, self-contained); alert at 4GB |
| R2 storage | 10 GB | gzip raw payloads, 30-day expiry on `biaslens-raw`, exclude raw archive if needed; alert at 8GB |
| Queues | 1M ops/month | keep queue fan-out optional; default cron sequential/low concurrency |
| Cron Triggers | included | 1 cron every 10 min; batching per run |

## Circuit breakers / kill switches

- `INGESTION_ENABLED=false` / `MCP_WRITES_ENABLED=false` / `PRESET_BLOCKLIST` env or `POST /api/v1/admin/kill` with admin key.
- `resolveAiSpendPolicy` + `AiSpendCircuitBreaker` (tested) for any future AI path.
- Health endpoint exposes `killSwitches`, counts and freshness so operator can spot runaway ingestion/claims.
- Request rate limits per agent/IP (claims 30/min, handoff 30/min, feedback 60/min, captions 120/min, MCP calls 240/min) with Retry-After. Each Worker instance counts separately, so a caller spread over several can go over; claim cap 10 active.
- If any free allowance reaches **95%** or paid tier is required: disable ingestion/writes via kill switch, notify Humza, do not upgrade.

## Agent cost analytics (PRJ-6210)

- `POST /api/v1/agents/cost/events` records per-agent/job token usage and cost; the admin dashboard (`GET /api/v1/admin/cost/dashboard?day=…`) reports daily totals, 80% budget alerts, per-job budget/anomaly alerts, cheaper-model fallback rules and the runaway-job kill switch (`AGENT_JOB_MAX_EVENTS`, `POST /api/v1/admin/cost/kill`). Under the default $0 policy any recorded paid spend raises `zero_spend_violation` and forces deterministic fallback. See `docs/ops/AGENT_COST_ANALYTICS.md`.

## Per-source/API cost tracking & free-tier budget alerts (PRJ-5610)

- Admin `GET /api/v1/admin/cost/sources` reports estimated monthly calls per source/API from enabled feed cadence (or an optional `calls` JSON override), free-quota ratio, $0 projected cost and 80%/95% alert thresholds (`budget_warning_80` / `budget_critical_95`). All policies enforce `paidSpendAllowed: false`; env overrides (`SOURCE_MONTHLY_QUOTA_<API>`) only lower quotas for drills. Offline snapshot: `npm run sources:report` → `docs/ops/SOURCE_API_COST_REPORT.md`; policy `docs/ops/SOURCE_API_COST_TRACKING.md`.

## Usage headroom & unit costs (PRJ-6103)

- Admin `GET /api/v1/admin/usage/headroom` reports free-tier usage/headroom for Workers requests, D1 reads/writes/storage, R2 archive storage, Queues and Vectorize, with 80%/95% alerts, anomaly detection and unit costs per 1k stories/claims/handoffs/MCP calls. See `docs/ops/USAGE_HEADROOM.md`.

## How reads stay bounded (PRJ-6142)

Loading every story and cluster costs about 10,000 D1 rows, so it must not happen on each request.

1. **Responses.** Anonymous `GET` responses marked `public` are reused for their `max-age`, up to 60 seconds, within each Cloudflare data centre. For up to 60 seconds after that (`stale-while-revalidate`), readers still get the copy at once while a new one is fetched. Reused answers do not touch D1. The `X-BiasLens-Cache: hit` header shows it.
2. **Rows.** Other requests read one version stamp. If it has not changed, they use rows held in Worker memory, or the copy shared by the data centre.
3. **D1 unavailable.** Pages opened there in the last day are answered with the last good copy, marked `X-BiasLens-Cache: last-edition` and `no-store`. Pages without a copy still fail.

Requests with an `Authorization` header or a cookie skip the response cache. Code: `apps/api/src/edge-cache.ts`, `apps/api/src/read-cache.ts`.

A removed story can stay visible for up to 2 minutes. During a D1 outage the last copy can still show a story removed in the previous 24 hours.

## Scale triggers (ask Humza before any spend)

- Workers requests > 80k/day consistently; D1 rows read > 4M/day; new items > 2k/day; R2 > 8 GB; DB > 4 GB.
- Options then: batching/caching first, then present cost estimate vs alternatives (Workers Paid $5/mo etc.), default remain free/degraded.
