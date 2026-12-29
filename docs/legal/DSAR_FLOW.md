# DSAR, export and erasure flows (PRJ-6173)

- **Version:** `dsar-v1` (`packages/shared/src/privacy.ts`, migration `0027_dsar_requests.sql`, drill `npm run dsar:drill`).
- **Purpose:** handle data-subject access requests (DSAR) for agent/account data: export, erasure (deletion) or both, with explicit deadlines, backups timetable, audit trail and a repeatable drill proving median handling <7 days.

## Data categories exported

`GET /api/v1/admin/dsar/:dsarId/export` builds a JSON bundle (`dsar-export-v1`) from live store data for `subjectId`:
- API key **metadata only** (`id`, `prefix`, scopes, created/expires/revoked, profile if present — never hashes or plaintext);
- claims, feedback, handoff creation events, audit events (actor/profile/meta), cost events and DSAR request history.
- `exportHash` (stable hash of bundle) is stored on the request; `dsar.export` audit event records counts/hash.

## Workflow / admin API (admin scope)

| Endpoint | Behaviour |
| --- | --- |
| `POST /api/v1/admin/dsar` `{ subjectId, requestType: "export"\|"erasure"\|"export_and_erasure", contact?, note? }` | Creates request `dsar_...` with status `received`, `receivedAt`, target due +7 days, statutory due +30 days, backups timetable snapshot; audit `dsar.created`. Duplicate create 409 `DSAR_EXISTS`; validation 400. |
| `GET /api/v1/admin/dsar?subjectId=&status=&limit=` | Lists requests with deadlines (`targetDays 7`, `statutoryDays 30`, `backupResidualDays 30`). |
| `GET /api/v1/admin/dsar/:dsarId` | Shows request + backups timetable (404 unknown). |
| `GET /api/v1/admin/dsar/:dsarId/export` | Builds export bundle + hash, marks request `exported` (completed stays completed), returns bundle/`exportHash`/timetable. |
| `POST /api/v1/admin/dsar/:dsarId/complete` `{ acknowledgeBackups: true, note? }` | For erasure/export_and_erasure requires `acknowledgeBackups: true` (`400 BACKUP_ACK_REQUIRED` returns timetable); erases subject data via store `eraseAgentData` (claims, feedback, handoffs, API keys, cost events, reputation resets; audit actors/profile pseudonymised to `erased_subject`/null; daily usage counters removed), sets status `completed`, `completedAt`, `handlingDays`, `deletionSummary`, timetable; audits `dsar.completed`. Already completed/rejected -> 409. Export-only completes without deletion. |

All endpoints require admin scope (anonymous 401, non-admin 403). Retention/retention policy cross-reference: `docs/legal/RETENTION_POLICY.md`.

## Backups timetable

`buildBackupsTimetable(now)` documents:
- D1 primary/live records: **immediate** hard delete/pseudonymisation on completion (no soft-delete recovery path).
- D1 automated backups / Time Travel: 14 daily + 4 weekly copies, **max residual 30 days**; restores must replay the DSAR erasure log (`erased_subject` tombstones) before serving/exporting.
- R2 raw archive: 30-day retention; no subject identifiers in raw feed payloads; expired by retention sweep.
- Audit/event logs: 30-90 days, PII-scrubbed; actors/targets pseudonymised on erasure.
- Derived DSAR export copies: secure deletion on completion except restricted evidence log.

## Drill

`npm run dsar:drill` (`scripts/dsar-drill.ts`) runs three sandbox `export_and_erasure` requests across staggered clocks (1/2/4 days), exports + complete erasures, checks deletion summaries and backups residual 30d, and asserts **median handling days < 7**; writes `docs/ops/DSAR_DRILL_REPORT.md` and exits non-zero on failure.

**Tests:** `apps/api/test/dsar-privacy-flows.test.ts` covers request validation/auth, deadlines, export bundle contents (no key hashes/plaintext), erasure of claims/feedback/handoffs/keys/cost events/audit pseudonymisation, backup acknowledgement requirement, completion handling days, drill CLI/report/docs and median <7 days.
