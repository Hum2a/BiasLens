# Backup, restore and disaster recovery

- **Tickets:** PRJ-6139, PRJ-6141
- **Status:** v1 plan + commands, 2026-12-28. Free-tier first.

## What is backed up

| Asset | Mechanism | Frequency / retention | Notes |
| --- | --- | --- | --- |
| D1 `biaslens-db` | D1 Time Travel (30 days on paid; 7 days on free — verify current Cloudflare allowance) + nightly `wrangler d1 export` to `backups/YYYY-MM-DD.sql` uploaded to R2 `biaslens-raw/backups/` | Nightly; keep 14 daily + 4 weekly | Export excludes no user accounts (none); contains stories/claims/keys hashes |
| R2 `biaslens-raw` | R2 object versioning enabled (if available free) + lifecycle 30-day expiry | Continuous; 30d archive | Raw payloads are reproducible from feeds except historical expired |
| Config/seeds | Git (`data/source-registry.seed.json`, `migrations/`, `wrangler.toml`, rubrics) | Every change | Restore by git checkout |
| Secrets | Cloudflare secret store only; encrypted vault backup by Humza (never git) | On rotation | Document key names only in SECRETS.md |
| Code | GitHub repo + archive tag `legacy-2025-archive` | Every PR | Redeploy previous Worker version via wrangler rollback |

## Backup commands (operator, not CI secrets)

```bash
# D1 export (local or CI with CLOUDFLARE_API_TOKEN secret)
wrangler d1 export biaslens-db --remote --output backups/biaslens-$(date +%F).sql
wrangler r2 object put biaslens-raw/backups/biaslens-$(date +%F).sql --file backups/biaslens-$(date +%F).sql

# Re-apply schema to a fresh D1
wrangler d1 migrations apply biaslens-db --remote
```

## Restore drill (run quarterly / before launch; record result here)

1. **Point-in-time D1:** restore to new DB from export SQL (`wrangler d1 execute biaslens-new --file backup.sql`), point `wrangler.toml` D1 binding at new DB in staging, verify `/api/v1/health` counts and `/api/v1/feed`.
2. **Fresh-account rebuild:** create new Cloudflare account resources (`biaslens-db`, `biaslens-raw`), apply migrations, seed registry via pipeline run (`smoke:live` cron), redeploy Worker from GitHub tag, verify reader/pick/MCP.
3. **Raw archive replay:** fetch a raw payload from R2, parse with current adapter, compare story id/hash deterministic (contentHash/simhash/id) against DB row.
4. Record RTO/RPO achieved in drill log; target RTO 4h / RPO 24h.

## Disaster scenarios

| Scenario | Response | RTO/RPO |
| --- | --- | --- |
| Bad deploy | `wrangler rollback` to previous version; kill switch `/admin/kill` if needed; no data loss | < 15 min |
| D1 corruption/deletion | Restore latest export/Time Travel to new DB; repoint binding; redeploy; verify counts | 1–2 h / ≤ 24h |
| R2 bucket loss | Re-run ingestion from enabled feeds (fresh data); historical raw archive lost (not user data) | 1h / n/a |
| Cloudflare account compromise | Rotate all secrets/API keys (revoke via admin/humza), disable Worker routes, recreate resources; notify per PRIVACY_DATA_MAP breach outline | 4h |
| Source outage/poisoning | Disable feed in registry, purge raw/stored items if malicious, rerun from trusted feeds | < 30 min |

## Ownership / cadence

- Backups automated via GitHub Actions scheduled workflow (fast-follow; secrets only in GitHub/Cloudflare).
- Restore drill before public launch and quarterly after; results logged in Projects ticket PRJ-6140 fast-follow.
- Free-tier limits: keep exports < R2 10GB; prune backups per retention.

## Known gaps

- Automated nightly export workflow and versioning enablement require Cloudflare credentials (operator to enable).
- D1 Time Travel retention on free plan may be shorter than 30 days; verify in dashboard before relying on it.
