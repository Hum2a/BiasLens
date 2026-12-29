/**
 * Offline pipeline queue contract + DLQ/quarantine drill (PRJ-6076, PRJ-6084).
 * No network/paid resources; exercises version compatibility, duplicate no-op, malformed DLQ,
 * poison retries, replay-after-fix, discard-reason requirement and DLQ age/depth alerts.
 * Usage: tsx scripts/queue-drill.ts [--json] [--write docs/ops/PIPELINE_QUEUE_DRILL_REPORT.md]
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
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
} from "@biaslens/shared";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const NOW = new Date("2026-12-28T12:30:00.000Z");
const checks: { id: string; passed: boolean; detail: string }[] = [];
const check = (id: string, passed: boolean, detail: string) => checks.push({ id, passed, detail });

// 1. Version compatibility (new producer -> old consumer additive downgrade, new consumer reads old)
const v2 = createQueueMessage({ type: "feed.ingest.requested", version: 2, producer: "ingest-cron", idempotencyKey: "feed:bbc:2026-12-28T12:30", now: NOW, payload: { feedId: "bbc-news-world-rss", reason: "scheduled", force: true, sourceId: "bbc-news" } });
const oldReadsNew = parseQueueMessage(v2, { consumerVersion: 1 });
const newReadsOld = parseQueueMessage(createQueueMessage({ type: "feed.ingest.requested", version: 1, producer: "old-producer", idempotencyKey: "feed:guardian:1", now: NOW, payload: { feedId: "guardian-world-rss", reason: "manual" } }), { consumerVersion: 2 });
const future = parseQueueMessage({ ...v2, version: 99 }, { consumerVersion: 2 });
check("v2_additive_read_by_v1_consumer", oldReadsNew.ok && oldReadsNew.message.downgraded && oldReadsNew.message.schemaVersionUsed === 1 && oldReadsNew.message.warnings.length > 0, oldReadsNew.ok ? oldReadsNew.message.warnings.join(" ") : oldReadsNew.reason);
check("v1_read_by_v2_consumer", newReadsOld.ok && newReadsOld.message.schemaVersionUsed === 1 && !newReadsOld.message.downgraded, newReadsOld.ok ? "ok" : newReadsOld.reason);
check("unknown_future_version_rejected", !future.ok && future.code === "UNSUPPORTED_MESSAGE_VERSION", future.ok ? "unexpected ok" : future.reason);

// 2. Duplicate delivery is a no-op (handler called once)
let calls = 0;
const baseState = createQueueConsumerState();
const handleOk = async () => { calls++; return { ok: true as const, result: { stories: 3 } }; };
const first = await consumeQueueMessage(v2, baseState, { stage: "ingest", handler: handleOk, now: NOW, consumerVersion: 2 });
const dup = await consumeQueueMessage(v2, first.state, { stage: "ingest", handler: handleOk, now: NOW, consumerVersion: 2 });
check("duplicate_noop", first.status === "processed" && dup.status === "duplicate" && calls === 1, `first=${first.status} dup=${dup.status} handlerCalls=${calls}`);

// 3. Malformed message goes to DLQ with reason and does not crash/loop
let malformedCalls = 0;
const malformed = await consumeQueueMessage({ messageId: "bad", type: "feed.ingest.requested", version: 1 }, baseState, { stage: "ingest", handler: async () => { malformedCalls++; return { ok: true as const }; }, now: NOW });
check("malformed_to_dlq", malformed.status === "dlq" && malformed.errorClass === "MALFORMED_MESSAGE" && malformedCalls === 0 && malformed.state.dlq.length === 1, malformed.status === "dlq" ? malformed.reason : malformed.status);

// 4. Poison message lands in DLQ after bounded retries; replay after fix succeeds; discard requires reason
const poisonMsg = createQueueMessage({ type: "cluster.recluster.requested", producer: "pipeline", idempotencyKey: "poison:cluster-1", maxAttempts: 3, now: NOW, payload: { clusterId: "cl_deadbeef01", reason: "manual" } });
let state = createQueueConsumerState();
let poisonCalls = 0;
const poisonHandler = async () => { poisonCalls++; return { ok: false as const, errorClass: "upstream_500", reason: "temporary failure", retryable: true }; };
const attempts: string[] = [];
for (let i = 0; i < 4; i++) {
  const out = await consumeQueueMessage(poisonMsg, state, { stage: "cluster", handler: poisonHandler, now: new Date(NOW.getTime() + i * 1000), backoffBaseMs: 1000 });
  attempts.push(out.status);
  state = out.state;
}
const poisonRecord = state.dlq.find((r) => r.idempotencyKey === "poison:cluster-1");
check("poison_bounded_then_dlq", attempts[0] === "retry" && attempts[1] === "retry" && attempts[2] === "dlq" && poisonCalls === 3 && Boolean(poisonRecord) && poisonRecord!.attempt === 3, `attempts=${attempts.join(",")} handlerCalls=${poisonCalls}`);
let replayCalls = 0;
const replayed = poisonRecord
  ? await replayPipelineDlqRecord(poisonRecord, { handler: async () => { replayCalls++; return { ok: true, result: { reclustered: true } }; }, now: new Date(NOW.getTime() + 5000) })
  : null;
check("replay_after_fix_succeeds", Boolean(replayed && replayed.succeeded && replayed.record.status === "replayed" && replayed.record.replayCount === 1 && replayCalls === 1), replayed ? `status=${replayed.record.status} replayCount=${replayed.record.replayCount}` : "no record");
const badDiscard = poisonRecord ? discardPipelineDlqRecord(poisonRecord, "", NOW) : { ok: false as const, error: "no record" };
const goodDiscard = poisonRecord ? discardPipelineDlqRecord(poisonRecord, "duplicate test fixture no longer needed", NOW) : { ok: false as const, error: "no record" };
check("discard_requires_reason", badDiscard.ok === false && goodDiscard.ok === true && goodDiscard.record.status === "discarded" && Boolean(goodDiscard.record.discardReason), `bad=${badDiscard.ok} good=${goodDiscard.ok}`);

// 5. Quarantine for parse/quality failures and DLQ age/depth alerts
const qualityMsg = createQueueMessage({ type: "webhook.deliver.requested", producer: "webhooks", idempotencyKey: "quality:webhook-1", now: NOW, payload: { subscriptionId: "sub_abc", eventId: "evt_1" } });
const quarantined = await consumeQueueMessage(qualityMsg, state, { stage: "webhook", handler: async () => ({ ok: false, errorClass: "quality_error", reason: "malformed payload quality gate", retryable: false }), now: NOW });
const allRecords = [...quarantined.state.dlq, ...(poisonRecord && !quarantined.state.dlq.some((r) => r.dlqId === poisonRecord.dlqId) ? [poisonRecord] : [])];
const alerts = evaluatePipelineDlqAlerts(allRecords, { now: new Date(NOW.getTime() + 120 * 60_000), maxPendingDepth: 1, maxPendingAgeMinutes: 60 });
check("quality_failure_quarantined", quarantined.status === "quarantined" && quarantined.record.kind === "quarantine" && quarantined.record.errorClass === "quality_error", quarantined.status === "quarantined" ? quarantined.record.reason : quarantined.status);
check("dlq_age_depth_alerts_fire", alerts.alerts.some((a) => a.code === "pipeline_dlq_age") && alerts.alerts.some((a) => a.code === "pipeline_quarantine_pending") && alerts.healthy === false, alerts.alerts.map((a) => a.code).join(","));

const passed = checks.every((c) => c.passed);
const report = {
  version: "pipeline-queue-drill-v1",
  contractVersion: QUEUE_CONTRACT_VERSION,
  dlqVersion: PIPELINE_DLQ_VERSION,
  generatedAt: NOW.toISOString(),
  passed,
  offline: true,
  paidCostUsd: 0,
  contracts: Object.fromEntries(Object.entries(QUEUE_MESSAGE_CONTRACTS).map(([type, c]) => [type, { latestVersion: c.latestVersion, versions: Object.keys(c.versions).map(Number) }])),
  checks,
  finalAlerts: alerts.alerts,
  notes: ["Offline drill only: no network/paid resources; exercises shared queue contracts/DLQ logic deterministically."],
};
if (args.includes("--json")) console.log(JSON.stringify(report, null, 2));
else {
  console.log(`pipeline queue drill: ${passed ? "PASS" : "FAIL"} | ${checks.map((c) => `${c.id}=${c.passed ? "ok" : "FAIL"}`).join(" ")}`);
  if (!passed) for (const c of checks.filter((x) => !x.passed)) console.log(` - ${c.id}: ${c.detail}`);
}
const idx = args.indexOf("--write");
if (idx >= 0) {
  const out = path.resolve(root, args[idx + 1] ?? "docs/ops/PIPELINE_QUEUE_DRILL_REPORT.md");
  const md = [
    "# Pipeline queue contract and DLQ drill report (PRJ-6076, PRJ-6084)",
    "",
    "- **Generated by:** `npm run queue:drill` (`scripts/queue-drill.ts`; offline deterministic, no network/paid resources)",
    `- **Versions:** ${QUEUE_CONTRACT_VERSION} / ${PIPELINE_DLQ_VERSION}`,
    `- **Result:** **${passed ? "PASS" : "FAIL"}** (${checks.filter((c) => c.passed).length}/${checks.length} checks).`,
    "",
    "## Checks",
    "",
    "| Check | Result | Detail |",
    "| --- | --- | --- |",
    ...checks.map((c) => `| ${c.id} | ${c.passed ? "PASS" : "FAIL"} | ${String(c.detail).replace(/\|/g, "\\|")} |`),
    "",
    "## DLQ alerts fired in drill",
    "",
    ...(alerts.alerts.length ? alerts.alerts.map((a) => `- **${a.code}** (${a.severity}): ${a.message}`) : ["- None."]),
    "",
    "## Notes",
    "",
    ...report.notes.map((n) => `- ${n}`),
    "",
    "Docs: `docs/ops/PIPELINE_QUEUE_CONTRACTS.md`.",
    "",
  ].join("\n");
  writeFileSync(out, md, "utf8");
  if (!args.includes("--json")) console.log(`wrote ${path.relative(root, out).replace(/\\/g, "/")}`);
}
if (!passed) process.exit(1);
