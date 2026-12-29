# Deployment and release management (v1)

- **Tickets:** PRJ-6128 (also 6129, 6139)
- **Status:** plan/config; requires Cloudflare credentials held by Humza; no paid resources enabled by default

## Environments

| Env | URL | Worker | D1 | R2 | Notes |
| --- | --- | --- | --- | --- | --- |
| Local | http://localhost:5173 (web) / :8787 (api) | Vite + tsx node app | MemoryStore fixtures | none | `npm run dev:api` / `dev:web`; no network for demo |
| Preview | `*.workers.dev` | `wrangler deploy --env preview` (fast-follow config) | `biaslens-db-preview` | `biaslens-raw-preview` | PR branches optional; no real users |
| Staging | `staging.biaslens.humza.website` (placeholder) | staging Worker | preview DB | preview R2 | Fixture/live smoke; canary |
| Production | `biaslens.humza.website` (confirmed by Humza 2026-12-28; DNS/cutover operator step) | `biaslens` Worker | `biaslens-db` | `biaslens-raw` | Only after launch checklist |

## Resources as code

- `apps/api/wrangler.toml` declares Worker, static assets, D1, R2, cron; `migrations/` in repo; secrets set via `wrangler secret put`.
- No Terraform/Pulumi in v1 (small surface, Wrangler config is the source of truth). Revisit at scale/team growth.

## CD flow (GitHub Actions; free tier)

1. PR → CI (`typecheck`, `test`, `build`, demo smoke, secret scan). No deploy on PR by default.
2. Merge to `master` → optional GitHub Actions deploy job (fast-follow) with `CLOUDFLARE_API_TOKEN` + account ID in GitHub secrets; runs `wrangler d1 migrations apply biaslens-db --remote` then `wrangler deploy`.
3. Smoke after deploy: `GET /api/v1/health`, `GET /api/v1/feed`, MCP `ping`; if fail, rollback.
4. Rollback: `wrangler deployments list` + `wrangler rollback <version>` or re-run deploy from previous tag; D1 migrations follow expand-contract (additive first) so previous Worker stays compatible.
5. Never force-push/rebase master; archive tag keeps legacy.

## First-time setup (operator, manual)

```bash
wrangler login
wrangler d1 create biaslens-db           # copy database_id into wrangler.toml
wrangler r2 bucket create biaslens-raw
wrangler d1 migrations apply biaslens-db --remote
wrangler secret put API_KEYS_JSON        # hashed keys from scripts/issue-key.ts
wrangler secret put GUARDIAN_API_KEY     # optional
npm --workspace @biaslens/web run build
wrangler deploy --config apps/api/wrangler.toml
```

After the first deploy, seed the DB by triggering ingestion once (uses the admin-scoped key; cron then polls due feeds every 10 minutes):

```bash
curl -sS -X POST https://biaslens.humza.website/api/v1/admin/ingest \
  -H "Authorization: Bearer $BIASLENS_ADMIN_KEY" -H 'Content-Type: application/json' \
  -d '{"forceAll":true}'
curl -sS https://biaslens.humza.website/api/v1/health
```

- Cron (`scheduled` handler in `apps/api/src/index.ts`) selects due feeds by cadence/priority/failure backoff (`selectDueFeeds`), respects robots/SSRF/conditional GET, runs the pipeline, upserts stories/clusters and records `fetch_attempts`/`ingestion_runs` in D1. Manual trigger requires `admin` scope; kill switch `INGESTION_ENABLED=false`/`admin/kill` stops it.

## Config / feature flags

- Env: `ALLOW_ANON_READ`, `MEME_EDITOR_URL`, `ALLOWED_ORIGINS`, `INGESTION_ENABLED`, `MCP_WRITES_ENABLED`, `PRESET_BLOCKLIST`, `MAX_ACTIVE_CLAIMS`, `RATE_LIMIT_DISABLED` (test only).
- Runtime kill: `POST /api/v1/admin/kill` (admin scope) toggles ingestion/writes/preset blocklist without deploy. The change is saved in D1 (`runtime_settings`), so it applies to every later request and to scheduled ingestion until it is turned back on. It cannot turn on something the deployed settings turn off. Check the result with `GET /api/v1/health`.

## Cost guardrails

- Stay on free tiers; no Workers Paid/Queues paid/AI paid without Humza. Before enabling paid resources, record estimate + approval in open decisions and ticket.
