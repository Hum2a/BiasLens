# Load testing, capacity limits & graceful degradation (PRJ-6153)

- **Versions:** `degradation-v1` (`packages/shared/src/degradation.ts`), `load-test-v1` (`scripts/load-test.ts`), feed degradation banner in `GET /api/v1/feed`.
- **Target:** sustain **5x expected peak for 30 minutes**, **p95 ranking read < 500 ms**, and show a **stale-data banner** during overload/stale-data drills.

## Load test

`npm run load:test -- --write docs/ops/LOAD_TEST_REPORT.md` runs a synthetic in-process workload (no network/paid resources):

- Generates **400 items per 5-minute cycle = 5x baseline (80)** across **6 cycles = 30 simulated minutes** with unique synthetic tokens so each item forms its own cluster (ranking is exercised at full cluster count).
- Measures ingestion time, repeated ranking-read p50/p95 (40 passes over all clusters) and meme-brief render p95 (top 25 clusters × 6 cycles).
- Runs the overload/stale drill through `assessDegradation` with elevated latency, queue depth, error rate and stale data.
- Committed report `docs/ops/LOAD_TEST_REPORT.md` (PASS: p95 ranking ≈154 ms < 500 ms, 400 clusters, stale_data + overload banners triggered). Numbers are local Node synthetic measurements — repeat against staging before production capacity sign-off.

## Graceful degradation policy (`assessDegradation`)

| Signal | Warn threshold (env) | Critical threshold (env) | Effect |
| --- | --- | --- | --- |
| p95 ranking latency | > `DEGRADE_P95_WARN_MS` (500 ms) | > `DEGRADE_P95_CRITICAL_MS` (900 ms) | degraded / overload |
| queue depth | > `DEGRADE_QUEUE_WARN` (100) | > `DEGRADE_QUEUE_CRITICAL` (250) | degraded / overload |
| data staleness | > `DEGRADE_STALE_WARN_MINUTES` (default `FRESHNESS_STALE_MINUTES`, 780 live, 30 if unset) | > `DEGRADE_STALE_CRITICAL_MINUTES` (twice that) | degraded, with only the stale notice. Old data alone never sheds load |
| error rate | > `DEGRADE_ERROR_WARN_RATE` (2%) | > `DEGRADE_ERROR_CRITICAL_RATE` (5%) | degraded / overload |

Outputs:

- `mode`: `normal` | `degraded` | `overload`
- `banners`: `stale_data` ("These headlines were last updated N hours ago") and/or `overload` ("High demand … smaller, cached feed") with severity
- `actions`: `feedLimit` (60 normal / 40 degraded / 20 overload), `disableNonEssential`, `preferCachedFeed`, `shedLoad`

`GET /api/v1/feed` computes staleness from the newest member `fetchedAt` and includes `degradation { version, mode, banners, actions }` whenever mode is not normal (existing responses unchanged when fresh).

## Capacity / autoscaling & queue limits (free-tier first)

- In-process ingestion stays cron-direct every 10 minutes (no paid Queues); runtime `maxFeeds` caps per cycle and batch size bounded by registry cadence.
- Cloudflare Workers/D1/R2 stay within free-tier limits (see `COST_GUARDRAILS.md` and `USAGE_HEADROOM.md`); if thresholds are reached, use degradation actions and kill switches (`POST /api/v1/admin/kill`) rather than upgrading.
- Exit ramps: reduce `maxFeeds`, force ETag/304 conditional GETs, serve cached feed with stale banner, disable non-essential endpoints, then present cost options to Humza before any paid tier.

**Tests:** `apps/api/test/breach-load-usage-uk-audit.test.ts` verifies pure degradation thresholds/banners/actions, feed stale-data banner with an aged store, load-test CLI report checks (pass, p95 < 500 ms, 5x/30 min, stale banner), and docs.
