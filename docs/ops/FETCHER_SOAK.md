# Fetcher load/soak test at target source counts (PRJ-5612)

- **Version/report:** `fetcher-soak-v1`; `scripts/fetcher-soak.ts`; generated report `docs/ops/FETCHER_SOAK_REPORT.md`.
- **Run:** `npm run soak:fetcher` (writes report), or `tsx scripts/fetcher-soak.ts --json --latency-ms 0` for CI assertion. Offline **mock transport**: no network, no secrets, no paid resources ($0).
- **What is exercised:** the real production code paths for `selectDueFeeds` (adaptive cadence + fair queue), `SafeFetcher` timeouts/retries/parser, `fetchAllFeeds` batching/concurrency, and feed state persistence in-memory. Only HTTP transport is mocked with deterministic 1 ms latency (default).

## Scenarios and caps

| Scenario | Sources | Feeds/source | Total feeds | Budget/cycle | Cycles |
| --- | ---: | ---: | ---: | ---: | ---: |
| `100 sources x 1 feed` | 100 | 1 | 100 | 100 | 3 |
| `500 sources x 1 feed` | 500 | 1 | 500 | 500 | 2 |
| `1000 sources x 1 feed` | 1000 | 1 | 1000 | 1000 | 2 |
| `100 sources x 5 feeds (fair cap 200/cycle)` | 100 | 5 | 500 | 200 | 3 |

Each cycle advances a simulated clock by 30 minutes; cycles use concurrency 4, 10-minute base cadence, 2 items/feed (12 items/hr normal velocity band), adaptive cadence on and fair queue on. The 100×5 scenario verifies the `maxFeeds` cap still covers every source each cycle (max 2 feeds/source/cycle) and all 500 unique feeds are reached across 3 cycles (never-polled feeds get max overdue priority).

## Thresholds / acceptance

- zero errors (fetch errors = 0);
- all unique feeds covered per scenario (`uniqueFeedsAttempted === totalFeeds`);
- all sources covered per cycle in the multi-feed scenario;
- p95 per-feed latency < 250 ms (offline mock; production values differ);
- total wall time < 30 s.

**Current result:** **PASS** — 100 sources (3 cycles, 300 attempts), 500 sources (2 cycles, 1000 attempts), 1000 sources (2 cycles, 2000 attempts), 100×5/budget 200 (3 cycles, 600 attempts, 500/500 unique, max 2/source/cycle); p95 ~16–18 ms; total ~13.4 s; 0 errors; $0. See `docs/ops/FETCHER_SOAK_REPORT.md` for full cycle detail.

## Known limitations / next steps

- Offline mock results show scheduler/queue/fetcher overhead, **not** live provider latency, Cloudflare Workers CPU/subrequest limits, or D1 write throughput; pair with `npm run smoke:live` (where permitted) and `docs/ops/LOAD_TEST_REPORT.md` / `USAGE_HEADROOM.md` before large source expansion.
- Simulated latency is constant; real 429/5xx/timeout tails are covered by SafeFetcher unit tests and `docs/ops/LOAD_AND_DEGRADATION.md`.
- D1 persistence is not exercised in this offline soak (in-memory state); D1 write amplification is tracked in `COST_MODEL.md`.
- **Tests:** `apps/api/test/backfill-soak.test.ts` runs the soak CLI with `--json --latency-ms 0` and asserts scenarios, thresholds and docs/report/changelog contract.
