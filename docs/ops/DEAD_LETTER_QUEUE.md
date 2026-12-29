# Ingestion dead-letter queue and replay (PRJ-5604)

- **Version:** `ingest-dlq-v1` (`packages/shared/src/deadLetter.ts`, table `ingest_dlq` from migration `0025_ingest_dlq.sql`).
- **Purpose:** persist failed ingestion feed fetches/items with error class/message and attempts, expose them to admins, and replay a single failed feed safely or discard with a recorded reason.

## Recording

- `runIngestion` writes a `pending` DLQ record whenever a due feed returns `status: "error"` (network/HTTP/robots/parse/security failures). Repeated identical failures for the same feed/error coalesce into one record with incremented `attempts` and updated `lastFailedAt`.
- Record fields: `dlqId`, `feedId`, `sourceId`, `kind` (`feed_error`), `errorClass`, `errorMessage`, `attempts`, `status` (`pending`/`replayed`/`discarded`), `firstFailedAt`, `lastFailedAt`, `replayedAt?`, `replayedRunId?`, `replayedStories?`, `discardedAt?`.
- Run summary adds `dlqWritten`; source health/pipeline metrics still reflect the failure and backoff/circuit breaker continues to apply.

## Admin API (admin scope)

| Endpoint | Purpose |
| --- | --- |
| `GET /api/v1/admin/dlq?status=pending&feedId=&limit=` | List DLQ records newest-first with `counts { total, pending, replayed, discarded }`. |
| `POST /api/v1/admin/dlq/:dlqId/replay` | Replay only the failed feed (`runIngestion({ feedIds: [feedId], forceAll: true, respectRobots: true })`). Success marks `replayed` with `replayedAt/replayedRunId/replayedStories`; another failure increments `attempts`, updates error/lastFailedAt and keeps `pending`. Writes audit `dlq.replay`; blocked by kill switch (`503`). |
| `POST /api/v1/admin/dlq/:dlqId/discard` `{ reason }` | Mark `discarded` with `discardedAt`; `reason` >=3 chars required; writes audit `dlq.discard`. |

### Error contracts

- `401 UNAUTHORIZED` / `403 FORBIDDEN_SCOPE` for non-admin callers; `404 NOT_FOUND` for unknown dlq id; `409 DLQ_NOT_PENDING` when replaying a replayed/discarded record; `400 VALIDATION_ERROR` for missing discard reason; `503 KILL_SWITCH` when ingestion is disabled.

## Operations

1. Triage pending records by feed/error class; repair the feed/endpoint or replace it (`docs/ops/BROKEN_FEED_REPAIR.md`).
2. Replay after the repair; verify health success and linked raw archive/story counts. If replay still fails, fix or discard with reason.
3. Never replay to bypass robots/paywalls/licences; quarantined sources remain skipped by ingestion.
4. Retention: keep replayed/discarded audit rows for investigation; counts are logged without secrets.

**Tests:** `apps/api/test/ingest-dead-letter.test.ts` covers error recording/coalescing, admin list/counts, replay success + failure attempts, discard validation, audit events and docs.
