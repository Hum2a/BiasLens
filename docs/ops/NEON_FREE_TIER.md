# Neon + D1 storage, 3x/day ingestion and the free-tier gate

## Layout
- **Neon Free** (project `autumn-poetry-19145247`, 0.25 CU fixed, scale-to-zero after the default 5 minutes) is the ingestion working store, reached only through Hyperdrive config `biaslens-neon` (binding `HYPERDRIVE`). It holds feed sync state, fetch attempts, ingestion run logs, raw-archive metadata/links and a full copy of stories/clusters used for dedupe and stable cluster ids.
- **D1 `biaslens-db`** is the lean read model. The site, API, health and the deploy smoke test read only D1. After each run D1 receives only new or changed stories/clusters (compared by content hash, title, excerpt, cluster, duplicate, lifecycle and publisher update time). Unchanged rows are not rewritten, registry rows are only updated when changed, and `fetch_attempts` rows are no longer written to D1.
- Nothing outside an ingestion run opens Neon, so public traffic cannot keep Neon awake.
- Cron: `0 6,13,20 * * *` (UTC).

## Retention
After each run: fetch attempts, ingestion runs and usage runs older than `LOG_RETENTION_DAYS` (7), orphaned raw-archive links, expired raw archives (R2 object + metadata), and stories/clusters whose publish date is older than `READ_MODEL_RETENTION_DAYS` (30). Neon keeps story history for at least 60 days.

## Free-tier gate
Ledger tables `usage_ledger` (per UTC day), `usage_runs` (per run) and `usage_alerts`, filled from D1 `meta.rows_read` / `meta.rows_written` (plus one read per `first()` lookup, which does not expose meta). Neon time is measured per run and charged as (active time + 5 minute suspend tail) x 0.25 CU.

| Budget env var | Default | Free limit |
| --- | --- | --- |
| `BUDGET_D1_ROWS_WRITTEN_PER_DAY` | 50,000 | 100,000 / day |
| `BUDGET_D1_ROWS_READ_PER_DAY` | 2,500,000 | 5,000,000 / day |
| `BUDGET_D1_ROWS_WRITTEN_PER_RUN` | 15,000 | per-run cap |
| `BUDGET_NEON_CU_HOURS_PER_MONTH` | 60 | 100 CU-hours / month |
| `BUDGET_NEON_STORAGE_GB` | 0.4 | 0.5 GB |
| `BUDGET_R2_OPS_PER_DAY` | 5,000 | R2 free tier |

Before each run the gate checks today's and this month's ledger. Over budget: the run is skipped and an alert is recorded. During a run, D1 story writes are capped by the per-run budget and the remaining daily budget. Public, admin and MCP write requests are refused with 503 `FREE_TIER_BUDGET` while over budget. Exceptions (`WORKS_OVER_BUDGET` in `apps/api/src/app.ts`): POST requests that only read (`pick`, `rank`, `stories/batch`), and things that must not wait a day (switches, complaints, takedowns, corrections, privacy requests, withdrawing keys and shares). `GET /api/v1/usage/gate` and `/api/v1/health` show the gate state from D1 only, and the deploy smoke test fails if the gate is blocked.

## Rotation
`NEON_API_KEY=... CLOUDFLARE_API_TOKEN=... npm run rotate:neon-connection` resets the Neon role password and updates Hyperdrive (and the Worker/GitHub secret `NEON_DATABASE_URL` if present). It never prints the connection string.
