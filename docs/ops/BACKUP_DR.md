# Backup, restore and disaster recovery

- **Tickets:** PRJ-6139, PRJ-6140, PRJ-6141
- **Last drill:** 2026-12-30, passed. See `docs/ops/RESTORE_DRILL_REPORT.md`. Run it again every quarter.

## What is backed up

| Asset | How | Kept for |
| --- | --- | --- |
| D1 `biaslens-db` | Time Travel: any minute can be restored | 7 days on the free plan |
| D1 `biaslens-db` | `.github/workflows/backup.yml` exports it at 04:20 UTC, test-restores it and stores `backups/d1/<date>.sql.gz` in the private R2 bucket `biaslens-raw` | Until deleted. An expiry rule is needed, see "Known gaps" |
| R2 raw feed payloads | One copy, addressed by content hash | 30 days |
| Neon working store | Not backed up. The next ingestion run fills it again | n/a |
| Code, migrations, source list, config | Git | Always |
| Secrets | Cloudflare and GitHub secret stores. Names only in `SECRETS.md` | n/a |

The export holds API key hashes. Keep it private: never upload it as a workflow artifact or commit it.

## Which restore to use

- **A bad story update:** use the rollback below. It takes seconds.
- **Bad data in the last 7 days:** Time Travel. It took 7 seconds in the drill and restores the whole database, so anything written since is lost.
- **The database is gone, or the damage is older than 7 days:** restore a nightly export into a new database.

Run these from `apps/api`. Switch ingestion off first (`POST /api/v1/admin/kill` with `{"ingestion": false}`).

### Time Travel

```bash
wrangler d1 time-travel info biaslens-db --env="" --timestamp="2026-12-30T02:00:00Z"   # prints the bookmark
wrangler d1 time-travel restore biaslens-db --env="" --bookmark="<bookmark>"
```

The restore prints a `previous_bookmark`. Keep it: restoring to it undoes the restore.

### Nightly export

```bash
wrangler r2 object get biaslens-raw/backups/d1/<date>.sql.gz --remote --file backup.sql.gz && gunzip backup.sql.gz
npm run --prefix ../.. backup:verify -- --file "$PWD/backup.sql" --restoring   # also lists migrations to apply
wrangler d1 create biaslens-db-restored
wrangler d1 execute biaslens-db-restored --remote --file backup.sql
# Put the new database_id and database_name in wrangler.toml, then:
wrangler d1 migrations apply biaslens-db-restored --env="" --remote
npm run --prefix ../.. synthetic:checks -- --base https://biaslens.humza.website
```

A restore writes about 72,000 rows and the free plan allows 100,000 a day for the whole Cloudflare account. So one full restore fits in a day, and a second does not. Rehearse locally with `--local --persist-to <folder>`, never into staging.

If anyone's data was erased on request after the backup was made, erase it again before readers see the site (`docs/legal/DSAR_FLOW.md`).

## Disaster scenarios

| Scenario | Response | RTO/RPO |
| --- | --- | --- |
| Bad deploy | `wrangler rollback` to previous version; kill switch `/admin/kill` if needed; no data loss | < 15 min |
| D1 corruption/deletion | Time Travel, or the latest export into a new database (see above) | 1–2 h / ≤ 24h |
| R2 bucket loss | Re-run ingestion from enabled feeds (fresh data); historical raw archive lost (not user data) | 1h / n/a |
| Cloudflare account compromise | Rotate all secrets/API keys (revoke via admin/humza), disable Worker routes, recreate resources; notify per PRIVACY_DATA_MAP breach outline | 4h |
| Source outage/poisoning | Disable feed in registry, purge raw/stored items if malicious, rerun from trusted feeds | < 30 min |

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

- **No expiry on nightly exports.** `docs/legal/DSAR_FLOW.md` promises backups are gone within 30 days, and the first one reaches that on 2027-01-29. The rule deletes files for good, so it needs Humza's approval: `wrangler r2 bucket lifecycle add biaslens-raw expire-d1-backups backups/d1/ --expire-days 30`.
- Every copy is in the same Cloudflare account. Losing the account loses the site's data.
- Up to 24 hours of data can be lost if Time Travel cannot be used.
- Restoring an export into a new remote D1 database has not been rehearsed, because of the daily write limit.
- GitHub switches off scheduled workflows in a public repository after 60 days without a commit.
- Links from raw payloads to stories made since the move to Neon are only in Neon, so they are not in the export.

## Automated backup / restore / DR drill (PRJ-6215)

- **Code:** `apps/api/src/backup.ts` (`backup-v1`): `createBackupSnapshot(store)` exports stories, clusters (incl. moderation lifecycles), claims, feedback, audit events, corrections, merges/cannot-links, label overrides, raw archive metadata, incidents/updates, cost events/kills, reputation resets and source quarantines with deterministic ordering. API key hashes/secrets are excluded (rotated via key management); raw payload bytes remain in R2 by content hash.
- **Restore:** `restoreBackupSnapshot(snapshot, targetStore)` restores into a fresh store and re-reads it to compare section hashes: full snapshot, **moderation history** (stories/clusters/corrections/overrides/merges/cannot-links), **audit history** and **claims + feedback**.
- **Targets:** RTO ≤ `DR_RTO_MINUTES` (default **30 minutes**); RPO ≤ `DR_RPO_MINUTES` (default **10 minutes**, measured as snapshot age at drill time).
- **Drill:** `npm run dr:drill -- --write docs/ops/DR_DRILL_REPORT.md` seeds a store with a converted claim, posted feedback, a quarantined cluster, correction, label override and audit events; snapshots at T-4 min, restores into a fresh MemoryStore and verifies integrity/RTO/RPO. Committed result: `docs/ops/DR_DRILL_REPORT.md` (**PASS** — RTO well under 30 min, RPO 4 min ≤ 10 min, moderation/audit/claims intact).

