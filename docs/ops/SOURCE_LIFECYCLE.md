# Source stale detection, auto-disable & retention/deletion (PRJ-5601, PRJ-5606)

- **Version:** `source-lifecycle-v1` (`packages/shared/src/sourceLifecycle.ts`; migration `0026_feed_auto_disable.sql` adds `feeds.auto_disabled_at`/`auto_disabled_reason`).
- **Docs:** `docs/legal/RETENTION_POLICY.md`, `docs/ops/DEAD_LETTER_QUEUE.md`.

## Stale detection, auto-disable and alerting (PRJ-5601)

- `assessFeedLifecycle(feed, state, now)` reports status `ok|stale|auto_disabled|licence_expired|disabled`, stale hours, failures, `stopPolling`, `flagStoredItems`, and alerts:
  - `feed_stale` warning when last success is older than `FEED_STALE_ALERT_HOURS` (default 13h, because updates are up to 10 hours apart);
  - `feed_auto_disabled` critical when consecutive failures reach `FEED_AUTO_DISABLE_FAILURES` (default 5) or `autoDisabledAt` is set;
  - `licence_expired` critical / `licence_expiring` warning (14-day window); expired licences stop polling and flag stored items for retention review.
- `runIngestion` evaluates each attempted feed, emits alerts in the run summary (`alerts[]`, `autoDisabledFeedIds[]`) and auto-disables a feed on reaching the failure threshold via `markFeedAutoDisabled`; scheduler `selectDueFeeds` skips auto-disabled feeds and expired licences unless `includeAutoDisabled` (admin replay path).
- `GET /api/v1/sources/health` exposes per-feed statuses including `auto_disabled`/`licence_expired`, `autoDisabledAt/Reason`, `flagStoredItems` and `alerts`; top-level `alerts` aggregates them.
- Admin recovery: `POST /api/v1/admin/sources/:feedId/reenable` clears auto-disable state and consecutive failures, audits `source.auto_reenabled`; repair workflow in `docs/ops/BROKEN_FEED_REPAIR.md` and replay via DLQ.

## Storage retention and deletion on licence expiry or takedown (PRJ-5606)

- `evaluateRetentionPlan({ feeds, stories, clusters, rawArchive, feedStates, now })` returns:
  - `stopPollingFeedIds`: disabled/expired/auto-disabled/licence-expired feeds;
  - `flaggedForReviewStoryIds`: stories from licence-expired/stopped sources flagged for retention review;
  - `purgeStoryIds`: taken-down stories/clusters (`lifecycle: "takedown"`) plus stories older than `ARTICLE_RETENTION_DAYS` (default 180);
  - `expiredRawArchiveHashes`: raw archive records past `expiresAt` or older than `ARCHIVE_RETENTION_DAYS` (default 30);
  - `alerts[]` with policy reasons and `summary` counts.
- Admin APIs: `GET /api/v1/admin/retention/plan` (admin scope) returns the plan; `POST /api/v1/admin/retention/sweep` deletes expired raw archive metadata/objects and purges purge-listed stories via `deleteStory`, audits `retention.sweep` with counts, and returns remaining `flaggedForReviewStoryIds`.
- Takedown remains immediate via moderation (`/api/v1/admin/review/:clusterId` takedown -> 410/hidden); retention sweep removes stored story rows and expired raw payload pointers. Audit events and minimal moderation records follow `RETENTION_POLICY.md`.

**Tests:** `apps/api/test/source-lifecycle-retention.test.ts` covers pure lifecycle assessment/alerts/auto-disable threshold, scheduler skips auto-disabled/expired, ingestion failure threshold auto-disable + run alerts, health exposure, admin re-enable, retention plan/sweep deletion of stories + raw archives, takedown/expiry/licence cases and docs.
