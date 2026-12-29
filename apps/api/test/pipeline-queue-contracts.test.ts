import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  QUEUE_CONTRACT_VERSION,
  PIPELINE_DLQ_VERSION,
  QUEUE_MESSAGE_CONTRACTS,
  createQueueConsumerState,
  createQueueMessage,
  parseQueueMessage,
  consumeQueueMessage,
  replayPipelineDlqRecord,
  discardPipelineDlqRecord,
  evaluatePipelineDlqAlerts,
  type PipelineDlqRecord,
} from "@biaslens/shared";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const NOW = new Date("2026-12-28T12:30:00.000Z");

describe("Pipeline queue contracts, versioning and idempotent consumers (PRJ-6076)", () => {
  it("builds versioned envelopes, validates payloads and enforces additive old/new compatibility", () => {
    expect(QUEUE_CONTRACT_VERSION).toBe("queue-contract-v1");
    expect(Object.keys(QUEUE_MESSAGE_CONTRACTS)).toEqual(["feed.ingest.requested", "cluster.recluster.requested", "webhook.deliver.requested"]);
    expect(QUEUE_MESSAGE_CONTRACTS["feed.ingest.requested"].latestVersion).toBe(2);
    expect(QUEUE_MESSAGE_CONTRACTS["feed.ingest.requested"].versions[2].compatibleWithPrevious).toBe(true);
    const v1 = createQueueMessage({ type: "feed.ingest.requested", version: 1, producer: "cron", idempotencyKey: "feed:bbc:1", now: NOW, payload: { feedId: "bbc-news-world-rss" } });
    expect(v1).toMatchObject({ messageId: expect.stringMatching(/^qm_[a-z0-9]{8,32}$/), type: "feed.ingest.requested", version: 1, idempotencyKey: "feed:bbc:1", attempt: 0, maxAttempts: 5, createdAt: NOW.toISOString(), producer: "cron", traceId: null, payload: { feedId: "bbc-news-world-rss", reason: "scheduled" } });
    expect(createQueueMessage({ type: "feed.ingest.requested", version: 1, producer: "cron", idempotencyKey: "feed:bbc:1", now: NOW, payload: { feedId: "bbc-news-world-rss" } }).messageId).toBe(v1.messageId);
    const v2 = createQueueMessage({ type: "feed.ingest.requested", version: 2, producer: "cron-v2", idempotencyKey: "feed:bbc:2", now: NOW, payload: { feedId: "bbc-news-world-rss", reason: "manual", force: true, sourceId: "bbc-news" } });
    expect(v2.payload).toEqual({ feedId: "bbc-news-world-rss", reason: "manual", force: true, sourceId: "bbc-news" });
    expect(() => createQueueMessage({ type: "unknown.type", producer: "x", payload: {} })).toThrow(/Unknown queue message type/);
    expect(() => createQueueMessage({ type: "feed.ingest.requested", version: 9, producer: "x", payload: {} })).toThrow(/Unsupported queue message version/);
    expect(() => createQueueMessage({ type: "feed.ingest.requested", producer: "x", payload: { reason: "manual" } })).toThrow(/Invalid payload/);
    expect(() => createQueueMessage({ type: "cluster.recluster.requested", producer: "x", payload: { clusterId: "bad" } })).toThrow(/Invalid payload/);

    // Old v1 consumer reads additive v2: downgraded to v1 schema with optional v2 fields stripped + warning.
    const oldReadsNew = parseQueueMessage(v2, { consumerVersion: 1 });
    expect(oldReadsNew.ok).toBe(true);
    if (oldReadsNew.ok) {
      expect(oldReadsNew.message).toMatchObject({ version: 2, schemaVersionUsed: 1, downgraded: true });
      expect(oldReadsNew.message.payload).toEqual({ feedId: "bbc-news-world-rss", reason: "manual" });
      expect(oldReadsNew.message.warnings.join(" ")).toMatch(/downgraded to v1/i);
    }
    // New v2 consumer reads v1 unchanged (schemaVersionUsed 1, not downgraded).
    const newReadsOld = parseQueueMessage(v1, { consumerVersion: 2 });
    expect(newReadsOld.ok).toBe(true);
    if (newReadsOld.ok) {
      expect(newReadsOld.message).toMatchObject({ version: 1, schemaVersionUsed: 1, downgraded: false });
      expect(newReadsOld.message.payload).toEqual({ feedId: "bbc-news-world-rss", reason: "scheduled" });
    }
    // Unknown future version / breaking old consumer failure -> reject without throwing.
    const future = parseQueueMessage({ ...v2, version: 99 }, { consumerVersion: 2 });
    expect(future).toMatchObject({ ok: false, code: "UNSUPPORTED_MESSAGE_VERSION" });
    // Unknown type and malformed envelope.
    expect(parseQueueMessage({ ...v1, type: "no.such.type" })).toMatchObject({ ok: false, code: "UNKNOWN_MESSAGE_TYPE" });
    expect(parseQueueMessage({ messageId: "bad" })).toMatchObject({ ok: false, code: "MALFORMED_MESSAGE" });
    expect(parseQueueMessage(null)).toMatchObject({ ok: false, code: "MALFORMED_MESSAGE" });
    // Invalid payload -> INVALID_PAYLOAD with message metadata preserved.
    const invalidPayload = parseQueueMessage({ ...v1, payload: { feedId: "" } });
    expect(invalidPayload).toMatchObject({ ok: false, code: "INVALID_PAYLOAD", messageId: v1.messageId, idempotencyKey: v1.idempotencyKey });
    // Remaining contract types validate.
    expect(parseQueueMessage(createQueueMessage({ type: "cluster.recluster.requested", producer: "pipeline", now: NOW, payload: { clusterId: "cl_abc123", reason: "manual" } })).ok).toBe(true);
    expect(parseQueueMessage(createQueueMessage({ type: "webhook.deliver.requested", producer: "webhooks", now: NOW, payload: { subscriptionId: "sub_1", eventId: "evt_1" } })).ok).toBe(true);
  });

  it("makes duplicate deliveries no-ops, routes malformed/unsupported messages to DLQ and bounds poison retries", async () => {
    const state = createQueueConsumerState();
    const msg = createQueueMessage({ type: "feed.ingest.requested", producer: "cron", idempotencyKey: "idem:1", now: NOW, payload: { feedId: "feed-1" } });
    let calls = 0;
    const handler = async () => { calls++; return { ok: true as const, result: { stories: 2 } }; };
    const run1 = await consumeQueueMessage(msg, state, { stage: "ingest", handler, now: NOW });
    expect(run1.status).toBe("processed");
    if (run1.status === "processed") expect(run1).toMatchObject({ result: { stories: 2 }, attempt: 1, downgraded: false });
    const run2 = await consumeQueueMessage(msg, run1.state, { stage: "ingest", handler, now: new Date(NOW.getTime() + 1000) });
    expect(run2.status).toBe("duplicate");
    expect(run2.state.processed["idem:1"].messageId).toBe(msg.messageId);
    expect(run2.status === "duplicate" && run2.duplicateOf).toBe(msg.messageId);
    expect(calls).toBe(1);

    // Malformed -> DLQ with reason, handler not called; repeated malformed upserts one pending record.
    let badCalls = 0;
    const badHandler = async () => { badCalls++; return { ok: true as const }; };
    const malformed = await consumeQueueMessage({ messageId: "bad" }, state, { stage: "ingest", handler: badHandler, now: NOW });
    expect(malformed.status).toBe("dlq");
    if (malformed.status === "dlq") expect(malformed).toMatchObject({ errorClass: "MALFORMED_MESSAGE", reason: expect.stringMatching(/Envelope validation failed/), record: { stage: "ingest", kind: "dlq", status: "pending" } });
    expect(badCalls).toBe(0);
    const unsupportedRaw = { ...msg, version: 99, idempotencyKey: "idem:future" };
    const unsupported = await consumeQueueMessage(unsupportedRaw, state, { stage: "ingest", handler: badHandler, now: NOW });
    expect(unsupported.status).toBe("dlq");
    if (unsupported.status === "dlq") expect(unsupported.errorClass).toBe("UNSUPPORTED_MESSAGE_VERSION");
    expect(badCalls).toBe(0);

    // Poison: maxAttempts 3; retry backoff 1000, 2000; third failure -> DLQ; fourth delivery no handler call.
    const poison = createQueueMessage({ type: "cluster.recluster.requested", producer: "pipeline", idempotencyKey: "poison:1", maxAttempts: 3, now: NOW, payload: { clusterId: "cl_deadbeef01" } });
    let poisonCalls = 0;
    const poisonHandler = async () => { poisonCalls++; return { ok: false as const, errorClass: "upstream_500", reason: "boom", retryable: true }; };
    let poisonState = createQueueConsumerState();
    const o1 = await consumeQueueMessage(poison, poisonState, { stage: "cluster", handler: poisonHandler, now: NOW });
    expect(o1).toMatchObject({ status: "retry", attempt: 1, maxAttempts: 3, retryAfterMs: 1000 });
    poisonState = o1.state;
    const o2 = await consumeQueueMessage(poison, poisonState, { stage: "cluster", handler: poisonHandler, now: NOW });
    expect(o2).toMatchObject({ status: "retry", attempt: 2, maxAttempts: 3, retryAfterMs: 2000 });
    poisonState = o2.state;
    const o3 = await consumeQueueMessage(poison, poisonState, { stage: "cluster", handler: poisonHandler, now: NOW });
    expect(o3.status).toBe("dlq");
    if (o3.status === "dlq") expect(o3).toMatchObject({ attempt: 3, maxAttempts: 3, errorClass: "upstream_500", record: { kind: "dlq", stage: "cluster", idempotencyKey: "poison:1", status: "pending" } });
    poisonState = o3.state;
    const o4 = await consumeQueueMessage(poison, poisonState, { stage: "cluster", handler: poisonHandler, now: NOW });
    expect(o4.status).toBe("dlq");
    expect(poisonCalls).toBe(3);
    expect(o4.state.dlq).toHaveLength(1);

    // Parse/quality failures quarantine immediately; non-retryable failure DLQs immediately; thrown handler retries.
    const qualityMsg = createQueueMessage({ type: "webhook.deliver.requested", producer: "webhooks", idempotencyKey: "q:1", now: NOW, payload: { subscriptionId: "sub", eventId: "evt" } });
    const q = await consumeQueueMessage(qualityMsg, createQueueConsumerState(), { stage: "webhook", handler: async () => ({ ok: false, errorClass: "quality_error", reason: "bad quality", retryable: false }), now: NOW });
    expect(q.status).toBe("quarantined");
    if (q.status === "quarantined") expect(q.record).toMatchObject({ kind: "quarantine", errorClass: "quality_error", status: "pending" });
    const nonRetry = await consumeQueueMessage({ ...qualityMsg, idempotencyKey: "nr:1" }, createQueueConsumerState(), { stage: "webhook", handler: async () => ({ ok: false, errorClass: "bad_request", reason: "invalid", retryable: false }), now: NOW });
    expect(nonRetry.status).toBe("dlq");
    const thrown = await consumeQueueMessage({ ...qualityMsg, idempotencyKey: "throw:1" }, createQueueConsumerState(), { stage: "webhook", handler: async () => { throw new Error("handler crashed"); }, now: NOW });
    expect(thrown).toMatchObject({ status: "retry", errorClass: "handler_exception", reason: "handler crashed" });
  });
});

describe("Pipeline DLQ replay, discard and age/depth alerts (PRJ-6084)", () => {
  const pendingRecord = (over: Partial<PipelineDlqRecord> = {}): PipelineDlqRecord => ({
    version: PIPELINE_DLQ_VERSION,
    dlqId: "pd_test0001",
    stage: "cluster",
    kind: "dlq",
    messageId: "qm_test00000001",
    type: "cluster.recluster.requested",
    idempotencyKey: "key-1",
    attempt: 1,
    maxAttempts: 2,
    errorClass: "upstream_500",
    reason: "boom",
    rawHash: "abc",
    message: { messageId: "qm_test00000001", type: "cluster.recluster.requested", version: 1, idempotencyKey: "key-1", attempt: 0, maxAttempts: 2, createdAt: NOW.toISOString(), producer: "pipeline", traceId: null, payload: { clusterId: "cl_abc123", reason: "manual" } },
    status: "pending",
    firstFailedAt: NOW.toISOString(),
    lastFailedAt: NOW.toISOString(),
    replayedAt: null,
    replayCount: 0,
    discardedAt: null,
    discardReason: null,
    ...over,
  });

  it("replays after fix, keeps pending on failure, requires discard reason and gates discarded/missing snapshots", async () => {
    const record = pendingRecord();
    const ok = await replayPipelineDlqRecord(record, { handler: async (m) => ({ ok: true, result: { clusterId: (m.payload as any).clusterId } }), now: new Date(NOW.getTime() + 60_000) });
    expect(ok.succeeded).toBe(true);
    expect(ok.record).toMatchObject({ status: "replayed", replayCount: 1, replayedAt: new Date(NOW.getTime() + 60_000).toISOString() });
    expect(ok.record.attempt).toBe(1);
    const fail = await replayPipelineDlqRecord(record, { handler: async () => ({ ok: false, errorClass: "upstream_500", reason: "still broken", retryable: true }), now: new Date(NOW.getTime() + 60_000) });
    expect(fail.succeeded).toBe(false);
    expect(fail.record).toMatchObject({ status: "pending", replayCount: 1, attempt: 2, reason: "still broken" });
    const thrown = await replayPipelineDlqRecord(record, { handler: async () => { throw new Error("still down"); }, now: NOW });
    expect(thrown.succeeded).toBe(false);
    expect(thrown.record).toMatchObject({ status: "pending", errorClass: "handler_exception", reason: "still down" });
    const discarded = discardPipelineDlqRecord(record, "duplicate fixture", NOW);
    expect(discarded.ok).toBe(true);
    if (discarded.ok) expect(discarded.record).toMatchObject({ status: "discarded", discardReason: "duplicate fixture", discardedAt: NOW.toISOString() });
    const replayDiscarded = await replayPipelineDlqRecord((discarded as any).record, { handler: async () => ({ ok: true }), now: NOW });
    expect(replayDiscarded).toMatchObject({ succeeded: false, outcome: { errorClass: "discarded_record" } });
    const noMessage = await replayPipelineDlqRecord({ ...record, message: null }, { handler: async () => ({ ok: true }), now: NOW });
    expect(noMessage).toMatchObject({ succeeded: false, outcome: { errorClass: "missing_message" }, record: { attempt: 2 } });
    // Discard requires reason.
    for (const bad of ["", "  ", "no"]) expect(discardPipelineDlqRecord(record, bad, NOW)).toMatchObject({ ok: false, error: expect.stringMatching(/discard_reason_required/) });
    const d1 = discardPipelineDlqRecord(record, "duplicate", NOW);
    expect(d1.ok).toBe(true);
    if (d1.ok) expect(discardPipelineDlqRecord(d1.record, "again", NOW)).toEqual({ ok: true, record: d1.record });
  });

  it("evaluates DLQ pending counts, oldest age and alert severity; healthy empty state", () => {
    expect(PIPELINE_DLQ_VERSION).toBe("pipeline-dlq-v1");
    const empty = evaluatePipelineDlqAlerts([], { now: NOW, maxPendingDepth: 2, maxPendingAgeMinutes: 30 });
    expect(empty).toMatchObject({ healthy: true, alerts: [], counts: { total: 0, pending: 0, pendingDlq: 0, pendingQuarantine: 0, replayed: 0, discarded: 0 }, oldestPendingAgeMinutes: null });
    const old = new Date(NOW.getTime() - 120 * 60_000).toISOString();
    const records: PipelineDlqRecord[] = [
      pendingRecord({ dlqId: "pd_1", kind: "dlq", firstFailedAt: old, lastFailedAt: old }),
      pendingRecord({ dlqId: "pd_2", kind: "quarantine", firstFailedAt: NOW.toISOString(), lastFailedAt: NOW.toISOString() }),
      pendingRecord({ dlqId: "pd_3", status: "replayed", replayedAt: NOW.toISOString() }),
      pendingRecord({ dlqId: "pd_4", status: "discarded", discardedAt: NOW.toISOString() }),
    ];
    const report = evaluatePipelineDlqAlerts(records, { now: NOW, maxPendingDepth: 2, maxPendingAgeMinutes: 60 });
    expect(report).toMatchObject({
      version: PIPELINE_DLQ_VERSION,
      generatedAt: NOW.toISOString(),
      policy: { maxPendingDepth: 2, maxPendingAgeMinutes: 60 },
      counts: { total: 4, pending: 2, pendingDlq: 1, pendingQuarantine: 1, replayed: 1, discarded: 1 },
      oldestPendingAgeMinutes: 120,
      healthy: false,
    });
    expect(report.alerts.map((a) => `${a.code}:${a.severity}`)).toEqual(expect.arrayContaining(["pipeline_dlq_depth:warning", "pipeline_dlq_age:critical", "pipeline_quarantine_pending:warning"]));
    expect(report.alerts.find((a) => a.code === "pipeline_dlq_depth")?.message).toContain("2 exceeds threshold 2");
    expect(report.notes.join(" ")).toMatch(/Replay requires a fixed handler/i);
    const criticalDepth = evaluatePipelineDlqAlerts([...records, pendingRecord({ dlqId: "pd_5" }), pendingRecord({ dlqId: "pd_6" })], { now: NOW, maxPendingDepth: 2, maxPendingAgeMinutes: 60 });
    expect(criticalDepth.alerts.find((a) => a.code === "pipeline_dlq_depth")?.severity).toBe("critical");
    // Replayed/discarded only -> healthy and no age.
    const resolved = evaluatePipelineDlqAlerts(records.filter((r) => r.status !== "pending"), { now: NOW });
    expect(resolved).toMatchObject({ healthy: true, alerts: [], oldestPendingAgeMinutes: null });
  });

  it("runs the queue drill CLI and documents contracts/DLQ/report/changelog", () => {
    const cli = spawnSync(process.execPath, [path.join(root, "node_modules/tsx/dist/cli.mjs"), path.join(root, "scripts/queue-drill.ts"), "--json"], { cwd: root, encoding: "utf8", timeout: 60_000 });
    expect(cli.status, cli.stderr).toBe(0);
    const parsed = JSON.parse(cli.stdout);
    expect(parsed).toMatchObject({ version: "pipeline-queue-drill-v1", contractVersion: QUEUE_CONTRACT_VERSION, dlqVersion: PIPELINE_DLQ_VERSION, passed: true, offline: true, paidCostUsd: 0 });
    expect(parsed.checks).toHaveLength(10);
    expect(parsed.checks.every((c: any) => c.passed)).toBe(true);
    expect(parsed.checks.map((c: any) => c.id)).toEqual(expect.arrayContaining(["v2_additive_read_by_v1_consumer", "v1_read_by_v2_consumer", "unknown_future_version_rejected", "duplicate_noop", "malformed_to_dlq", "poison_bounded_then_dlq", "replay_after_fix_succeeds", "discard_requires_reason", "quality_failure_quarantined", "dlq_age_depth_alerts_fire"]));
    expect(parsed.finalAlerts.map((a: any) => a.code)).toEqual(expect.arrayContaining(["pipeline_dlq_depth", "pipeline_dlq_age", "pipeline_quarantine_pending"]));
    const report = readFileSync(path.join(root, "docs/ops/PIPELINE_QUEUE_DRILL_REPORT.md"), "utf8");
    for (const term of ["PRJ-6076", "PRJ-6084", "queue-contract-v1", "pipeline-dlq-v1", "PASS", "poison_bounded_then_dlq", "replay_after_fix_succeeds", "discard_requires_reason", "quality_failure_quarantined", "pipeline_dlq_depth", "pipeline_quarantine_pending"]) expect(report).toContain(term);
    const doc = readFileSync(path.join(root, "docs/ops/PIPELINE_QUEUE_CONTRACTS.md"), "utf8");
    for (const term of ["PRJ-6076", "PRJ-6084", "queue-contract-v1", "pipeline-dlq-v1", "createQueueMessage", "parseQueueMessage", "consumeQueueMessage", "MALFORMED_MESSAGE", "UNKNOWN_MESSAGE_TYPE", "UNSUPPORTED_MESSAGE_VERSION", "INVALID_PAYLOAD", "feed.ingest.requested", "v1 consumers read v2", "duplicate", "pipeline_quarantine_pending", "pipeline_dlq_depth", "pipeline_dlq_age", "replayPipelineDlqRecord", "discardPipelineDlqRecord", "discard_reason_required", "evaluatePipelineDlqAlerts", "queue:drill", "Limits"]) expect(doc).toContain(term);
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    for (const term of ["PRJ-6076", "PRJ-6084", "queue-contract-v1", "pipeline-dlq-v1", "queue:drill", "PIPELINE_QUEUE_DRILL_REPORT.md", "PIPELINE_QUEUE_CONTRACTS.md"]) expect(changelog).toContain(term);
    const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
    expect(pkg.scripts["queue:drill"]).toContain("scripts/queue-drill.ts");
  });
});
