# Pipeline queue contracts, versioning, idempotency and DLQ/quarantine (PRJ-6076, PRJ-6084)

- **Versions:** `queue-contract-v1`, `pipeline-dlq-v1` (`packages/shared/src/pipelineQueue.ts`); drill `scripts/queue-drill.ts` (`npm run queue:drill`, report `docs/ops/PIPELINE_QUEUE_DRILL_REPORT.md`).
- **Purpose:** versioned Zod message contracts with explicit compatibility rules, idempotent at-least-once consumer handling, bounded retries, DLQ/quarantine with replay/discard and age/depth alerts. Offline/$0; no paid queue required.

## Envelope and contracts

`QueueEnvelopeSchema`: `messageId` (`qm_...` deterministic), `type`, `version` (1..99), `idempotencyKey` (1..200, deterministic if omitted), `attempt` (≥0), `maxAttempts` (1..20 default 5), `createdAt` (ISO), `producer`, `traceId?`, `payload`.

| Type | Versions | Payload | Compatibility |
| --- | --- | --- | --- |
| `feed.ingest.requested` | v1, v2 (latest) | v1 `{feedId, reason?}`; v2 adds optional `force?`, `sourceId?` | v2 additive-compatible: v1 consumers read v2 via v1 schema (unknown optional fields stripped, `downgraded: true`, warning); v2 consumers read v1 unchanged |
| `cluster.recluster.requested` | v1 | `{clusterId (cl_...), reason?}` | — |
| `webhook.deliver.requested` | v1 | `{subscriptionId, eventId}` | — |

`createQueueMessage({type, version?, payload, producer, idempotencyKey?, now?, maxAttempts?, traceId?})` validates payload and returns envelope. `parseQueueMessage(raw, {consumerVersion?})` returns `{ok:true, message, schemaVersionUsed, downgraded, warnings}` or `{ok:false, code, reason, errors, messageId, type, version, idempotencyKey}` with codes `MALFORMED_MESSAGE`, `UNKNOWN_MESSAGE_TYPE`, `UNSUPPORTED_MESSAGE_VERSION`, `INVALID_PAYLOAD`. Breaking versions (`compatibleWithPrevious:false`) are rejected for older consumers; unknown future versions are rejected without throwing.

## Consumer, retries, idempotency

`consumeQueueMessage(raw, state, {stage, handler, now?, consumerVersion?, maxAttempts?, backoffBaseMs?, backoffMaxMs?})` returns updated `QueueConsumerState {processed, attempts, dlq}` and outcome:
- **Duplicate** idempotency key already in `processed`: `status:"duplicate"` no-op (handler not called, attempts unchanged).
- **Malformed/unsupported/unknown/invalid payload:** straight to DLQ (`status:"dlq"`, errorClass = parse code, reason), handler never called, no exception → no crash loop; repeated identical malformed message upserts same pending record.
- **Handler success:** key recorded in `processed`, `status:"processed"` with result.
- **Retryable transient failure:** `status:"retry"` with deterministic exponential backoff `min(max, base * 2^(attempt-1))` (base 1000ms, max 60s default) until `maxAttempts`; poison message lands in DLQ on final attempt (`status:"dlq"`). Subsequent deliveries after max attempts return `dlq` (`max_attempts_exceeded`/existing record) without calling handler again.
- **Quarantine:** `quarantine:true` or errorClass `parse_error|quality_error|schema_error|policy_error` → `status:"quarantined"`, record `kind:"quarantine"`; `retryable:false` → immediate `kind:"dlq"`; thrown handler exception becomes retryable `handler_exception`.

## DLQ records, replay, discard, alerts

`PipelineDlqRecord`: `dlqId` deterministic `pd_...`, `stage`, `kind` (`dlq|quarantine`), `messageId/type/idempotencyKey`, `attempt/maxAttempts`, `errorClass`, `reason`, `rawHash` (safe raw fingerprint; no secrets), parsed `message` snapshot for replay, `status` (`pending|replayed|discarded`), `firstFailedAt/lastFailedAt`, `replayedAt/replayCount`, `discardedAt/discardReason`.

- `replayPipelineDlqRecord(record, {handler, now?, stage?})`: runs fixed handler on parsed snapshot; success marks `status:"replayed"`, `replayedAt`, `replayCount+1`; failure stays `pending`, increments attempt/replayCount and updates error. Discarded records cannot replay (`discarded_record`); malformed/missing snapshot fails gracefully (`missing_message`/parse code). Caller records admin audit; no secrets/payload raw dumps.
- `discardPipelineDlqRecord(record, reason, now?)`: requires reason (≥3 chars) else `{ok:false, error:"discard_reason_required (min 3 chars)"}`; valid sets `status:"discarded"`, `discardedAt`, `discardReason`; already-discarded idempotent.
- `evaluatePipelineDlqAlerts(records, {now?, maxPendingDepth?, maxPendingAgeMinutes?})`: counts pending/pendingDlq/pendingQuarantine/replayed/discarded, oldest pending age; alerts `pipeline_dlq_depth` (warning at threshold, critical at 2×), `pipeline_dlq_age` (warning at minutes, critical at 2×), `pipeline_quarantine_pending` (warning); returns `healthy: alerts.length===0` and policy echoes. Wire alerts into observability/on-call delivery separately (`docs/ops/OBSERVABILITY_ALERTS.md`).

## Drill / verification

`npm run queue:drill` runs 10 offline checks: v2→v1 additive downgrade, v1→v2 read, unknown future version rejection, duplicate no-op, malformed→DLQ, poison bounded retries (3 handler calls)→DLQ, replay-after-fix succeeds, discard requires reason, quality failure quarantined, age/depth/quarantine alerts fire. Current result **PASS** (`docs/ops/PIPELINE_QUEUE_DRILL_REPORT.md`).

**Limits:** no live Cloudflare Queue/Worker consumer is deployed yet (v1 cron-direct, $0); persistence adapter for `PipelineDlqRecord`/`QueueConsumerState` and admin HTTP endpoints are follow-up wiring; thresholds/backoff are configurable defaults, not yet env-driven at runtime.
**Tests:** `apps/api/test/pipeline-queue-contracts.test.ts` covers contracts/parse compatibility/duplicates/malformed/poison/quarantine/replay/discard/alerts/CLI drill/docs/changelog.
