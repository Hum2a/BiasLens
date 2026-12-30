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

## Undo a bad story update (PRJ-6082)

Each update is saved in one transaction. If a run fails part-way, nothing changes and readers keep the previous stories. An update is also refused, with an `edition_refused` alert, if more than 5% of its stories or clusters have no headline, no link, no stories or a broken score.

To undo an update that was published but is wrong, use an admin key:

1. `GET /api/v1/admin/editions` lists the last 6 updates, newest first.
2. `POST /api/v1/admin/editions/{id}/rollback` undoes that update and every later one. It takes seconds, and cached pages follow within 2 minutes. It also switches ingestion off, or the next run would publish the same stories again.
3. Fix the cause, then switch ingestion back on: `POST /api/v1/admin/kill` with `{"ingestion": true}`.

What it does and does not change:

- Stories and clusters the update changed go back to what they were. Ones it added are archived, not deleted, because claims and feedback may point at them.
- Stories that were removed or quarantined after the update stay that way.
- Other admin edits made after the update, such as a merged cluster or a new summary, are undone if the update touched the same story or cluster.

## Known gaps

- Automated nightly export workflow and versioning enablement require Cloudflare credentials (operator to enable).
- D1 Time Travel retention on free plan may be shorter than 30 days; verify in dashboard before relying on it.

## Automated backup / restore / DR drill (PRJ-6215)

- **Code:** `apps/api/src/backup.ts` (`backup-v1`): `createBackupSnapshot(store)` exports stories, clusters (incl. moderation lifecycles), claims, feedback, audit events, corrections, merges/cannot-links, label overrides, raw archive metadata, incidents/updates, cost events/kills, reputation resets and source quarantines with deterministic ordering. API key hashes/secrets are excluded (rotated via key management); raw payload bytes remain in R2 by content hash.
- **Restore:** `restoreBackupSnapshot(snapshot, targetStore)` restores into a fresh store and re-reads it to compare section hashes: full snapshot, **moderation history** (stories/clusters/corrections/overrides/merges/cannot-links), **audit history** and **claims + feedback**.
- **Targets:** RTO ≤ `DR_RTO_MINUTES` (default **30 minutes**); RPO ≤ `DR_RPO_MINUTES` (default **10 minutes**, measured as snapshot age at drill time).
- **Drill:** `npm run dr:drill -- --write docs/ops/DR_DRILL_REPORT.md` seeds a store with a converted claim, posted feedback, a quarantined cluster, correction, label override and audit events; snapshots at T-4 min, restores into a fresh MemoryStore and verifies integrity/RTO/RPO. Committed result: `docs/ops/DR_DRILL_REPORT.md` (**PASS** — RTO well under 30 min, RPO 4 min ≤ 10 min, moderation/audit/claims intact).
- **Production enablement (operator):** schedule nightly D1 export to R2 (`wrangler d1 export`), enable R2 object versioning/lifecycle, quarterly live restore rehearsal using this drill as the checklist.

