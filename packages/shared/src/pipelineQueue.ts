/** Pipeline queue message contracts, versioning, idempotent consumption and DLQ/quarantine handling (PRJ-6076, PRJ-6084). */
import { z } from "zod";
import { hashText64 } from "./memeDedupe";

export const QUEUE_CONTRACT_VERSION = "queue-contract-v1";
export const PIPELINE_DLQ_VERSION = "pipeline-dlq-v1";
export const DEFAULT_QUEUE_MAX_ATTEMPTS = 5;
export const DEFAULT_QUEUE_BACKOFF_BASE_MS = 1000;
export const DEFAULT_QUEUE_BACKOFF_MAX_MS = 60_000;

export const QueueEnvelopeSchema = z.object({
  messageId: z.string().regex(/^qm_[a-z0-9]{8,32}$/),
  type: z.string().min(1).max(80),
  version: z.number().int().min(1).max(99),
  idempotencyKey: z.string().min(1).max(200),
  attempt: z.number().int().min(0).max(100).optional().default(0),
  maxAttempts: z.number().int().min(1).max(20).optional().default(DEFAULT_QUEUE_MAX_ATTEMPTS),
  createdAt: z.string().datetime(),
  producer: z.string().min(1).max(120),
  traceId: z.string().max(120).nullable().optional(),
  payload: z.unknown(),
});
export interface QueueMessage {
  messageId: string;
  type: string;
  version: number;
  idempotencyKey: string;
  attempt: number;
  maxAttempts: number;
  createdAt: string;
  producer: string;
  traceId: string | null;
  payload: unknown;
}

export interface QueuePayloadContract {
  schema: z.ZodTypeAny;
  /** True when this version only adds optional fields / remains readable by the previous consumer version. */
  compatibleWithPrevious: boolean;
  description: string;
}

export interface QueueTypeContract {
  type: string;
  latestVersion: number;
  versions: Record<number, QueuePayloadContract>;
}

const FeedIngestPayloadV1 = z.object({
  feedId: z.string().min(1).max(120),
  reason: z.enum(["scheduled", "manual", "replay"]).optional().default("scheduled"),
});
const FeedIngestPayloadV2 = FeedIngestPayloadV1.extend({
  force: z.boolean().optional(),
  sourceId: z.string().min(1).max(120).optional(),
});
const ReclusterPayloadV1 = z.object({
  clusterId: z.string().regex(/^cl_[a-z0-9]+$/),
  reason: z.enum(["new_member", "manual", "correction"]).optional().default("new_member"),
});
const WebhookDeliverPayloadV1 = z.object({
  subscriptionId: z.string().min(1).max(120),
  eventId: z.string().min(1).max(120),
});

/** Versioned queue contracts. Additive v2 messages are downgrade-readable by v1 consumers (unknown optional fields stripped). */
export const QUEUE_MESSAGE_CONTRACTS: Record<string, QueueTypeContract> = {
  "feed.ingest.requested": {
    type: "feed.ingest.requested",
    latestVersion: 2,
    versions: {
      1: { schema: FeedIngestPayloadV1, compatibleWithPrevious: false, description: "Fetch one due feed: {feedId, reason?}." },
      2: { schema: FeedIngestPayloadV2, compatibleWithPrevious: true, description: "Backward-compatible additive v2: optional force/sourceId; v1 consumers strip them." },
    },
  },
  "cluster.recluster.requested": {
    type: "cluster.recluster.requested",
    latestVersion: 1,
    versions: {
      1: { schema: ReclusterPayloadV1, compatibleWithPrevious: false, description: "Re-run clustering for one cluster: {clusterId, reason?}." },
    },
  },
  "webhook.deliver.requested": {
    type: "webhook.deliver.requested",
    latestVersion: 1,
    versions: {
      1: { schema: WebhookDeliverPayloadV1, compatibleWithPrevious: false, description: "Deliver one webhook event: {subscriptionId, eventId}." },
    },
  },
};

export function makeQueueMessageId(input: { type: string; version: number; idempotencyKey: string; producer: string; createdAt: string; payload: unknown }): string {
  return `qm_${hashText64(JSON.stringify(input)).slice(0, 20)}`;
}

/** Build a versioned envelope after validating the payload against its contract version. */
export function createQueueMessage(input: {
  type: string;
  version?: number;
  payload: unknown;
  producer: string;
  idempotencyKey?: string;
  now?: Date;
  maxAttempts?: number;
  traceId?: string | null;
}): QueueMessage {
  const contract = QUEUE_MESSAGE_CONTRACTS[input.type];
  if (!contract) throw new Error(`Unknown queue message type: ${input.type}`);
  const version = input.version ?? contract.latestVersion;
  const payloadContract = contract.versions[version];
  if (!payloadContract) throw new Error(`Unsupported queue message version ${input.type} v${version}`);
  const parsed = payloadContract.schema.safeParse(input.payload);
  if (!parsed.success) throw new Error(`Invalid payload for ${input.type} v${version}: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  const now = input.now ?? new Date();
  const createdAt = now.toISOString();
  const producer = input.producer.trim() || "unknown-producer";
  const idempotencyKey = input.idempotencyKey?.trim() || `${input.type}:${hashText64(JSON.stringify({ payload: parsed.data, producer, createdAt: createdAt.slice(0, 16) })).slice(0, 20)}`;
  const messageId = makeQueueMessageId({ type: input.type, version, idempotencyKey, producer, createdAt, payload: parsed.data });
  return {
    messageId,
    type: input.type,
    version,
    idempotencyKey,
    attempt: 0,
    maxAttempts: Math.max(1, Math.min(20, Math.floor(input.maxAttempts ?? DEFAULT_QUEUE_MAX_ATTEMPTS))),
    createdAt,
    producer,
    traceId: input.traceId ?? null,
    payload: parsed.data,
  };
}

export type QueueParseFailureCode = "MALFORMED_MESSAGE" | "UNKNOWN_MESSAGE_TYPE" | "UNSUPPORTED_MESSAGE_VERSION" | "INVALID_PAYLOAD";

export interface QueueParseFailure {
  ok: false;
  code: QueueParseFailureCode;
  reason: string;
  errors: string[];
  messageId: string | null;
  type: string | null;
  version: number | null;
  idempotencyKey: string | null;
}

export interface QueueParseSuccess {
  ok: true;
  message: QueueMessage & { schemaVersionUsed: number; downgraded: boolean; warnings: string[] };
  matchedVersion: boolean;
}

export type QueueParseResult = QueueParseSuccess | QueueParseFailure;

/** Parse/validate an envelope for a consumer version, with explicit additive old/new compatibility rules. */
export function parseQueueMessage(raw: unknown, opts: { consumerVersion?: number } = {}): QueueParseResult {
  const base = QueueEnvelopeSchema.safeParse(raw);
  if (!base.success) {
    const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    return {
      ok: false,
      code: "MALFORMED_MESSAGE",
      reason: `Envelope validation failed: ${base.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
      errors: base.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
      messageId: typeof o.messageId === "string" ? o.messageId : null,
      type: typeof o.type === "string" ? o.type : null,
      version: typeof o.version === "number" ? o.version : null,
      idempotencyKey: typeof o.idempotencyKey === "string" ? o.idempotencyKey : null,
    };
  }
  const env = base.data;
  const contract = QUEUE_MESSAGE_CONTRACTS[env.type];
  if (!contract) {
    return { ok: false, code: "UNKNOWN_MESSAGE_TYPE", reason: `Unknown message type "${env.type}"`, errors: [], messageId: env.messageId, type: env.type, version: env.version, idempotencyKey: env.idempotencyKey };
  }
  if (!contract.versions[env.version]) {
    return { ok: false, code: "UNSUPPORTED_MESSAGE_VERSION", reason: `Unsupported future version ${env.type} v${env.version} (latest ${contract.latestVersion})`, errors: [], messageId: env.messageId, type: env.type, version: env.version, idempotencyKey: env.idempotencyKey };
  }
  const consumerVersion = Math.max(1, Math.min(contract.latestVersion, Math.floor(opts.consumerVersion ?? contract.latestVersion)));
  let schemaVersionUsed = env.version;
  let downgraded = false;
  const warnings: string[] = [];
  if (env.version > consumerVersion) {
    let compatible = true;
    for (let v = consumerVersion + 1; v <= env.version; v++) {
      if (!contract.versions[v]?.compatibleWithPrevious) {
        compatible = false;
        break;
      }
    }
    if (!compatible) {
      return { ok: false, code: "UNSUPPORTED_MESSAGE_VERSION", reason: `Consumer v${consumerVersion} cannot read breaking message ${env.type} v${env.version}`, errors: [], messageId: env.messageId, type: env.type, version: env.version, idempotencyKey: env.idempotencyKey };
    }
    schemaVersionUsed = consumerVersion;
    downgraded = true;
    warnings.push(`v${env.version} message downgraded to v${consumerVersion} schema (additive-compatible); unknown optional fields stripped.`);
  }
  const payloadContract = contract.versions[schemaVersionUsed];
  const payloadParsed = payloadContract.schema.safeParse(env.payload);
  if (!payloadParsed.success) {
    return {
      ok: false,
      code: "INVALID_PAYLOAD",
      reason: `Payload validation failed for ${env.type} v${schemaVersionUsed}: ${payloadParsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
      errors: payloadParsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
      messageId: env.messageId,
      type: env.type,
      version: env.version,
      idempotencyKey: env.idempotencyKey,
    };
  }
  const message = {
    messageId: env.messageId,
    type: env.type,
    version: env.version,
    idempotencyKey: env.idempotencyKey,
    attempt: env.attempt ?? 0,
    maxAttempts: env.maxAttempts ?? DEFAULT_QUEUE_MAX_ATTEMPTS,
    createdAt: env.createdAt,
    producer: env.producer,
    traceId: env.traceId ?? null,
    payload: payloadParsed.data,
    schemaVersionUsed,
    downgraded,
    warnings,
  };
  return {
    ok: true,
    matchedVersion: schemaVersionUsed === env.version,
    message,
  };
}

// ---------------- DLQ / quarantine / consumer handling (PRJ-6084) ----------------

export type PipelineDlqStatus = "pending" | "replayed" | "discarded";
export type PipelineDlqKind = "dlq" | "quarantine";

export interface PipelineDlqRecord {
  version: string;
  dlqId: string;
  stage: string;
  kind: PipelineDlqKind;
  messageId: string | null;
  type: string | null;
  idempotencyKey: string | null;
  attempt: number;
  maxAttempts: number;
  errorClass: string;
  reason: string;
  rawHash: string;
  message: QueueMessage | null;
  status: PipelineDlqStatus;
  firstFailedAt: string;
  lastFailedAt: string;
  replayedAt: string | null;
  replayCount: number;
  discardedAt: string | null;
  discardReason: string | null;
}

export interface QueueConsumerState {
  version: string;
  processed: Record<string, { messageId: string; processedAt: string }>;
  attempts: Record<string, number>;
  dlq: PipelineDlqRecord[];
}

export function createQueueConsumerState(): QueueConsumerState {
  return { version: QUEUE_CONTRACT_VERSION, processed: {}, attempts: {}, dlq: [] };
}

export type QueueHandlerResult =
  | { ok: true; result?: unknown }
  | { ok: false; errorClass?: string; reason: string; retryable?: boolean; quarantine?: boolean };

export type QueueHandler = (message: QueueMessage & { schemaVersionUsed: number; downgraded: boolean }, ctx: { attempt: number; maxAttempts: number; stage: string }) => QueueHandlerResult | Promise<QueueHandlerResult>;

export type QueueConsumeOutcome =
  | { status: "processed"; messageId: string; idempotencyKey: string; attempt: number; result: unknown; downgraded: boolean; state: QueueConsumerState }
  | { status: "duplicate"; messageId: string | null; idempotencyKey: string; attempt: number; duplicateOf: string | null; state: QueueConsumerState }
  | { status: "retry"; messageId: string; idempotencyKey: string; attempt: number; maxAttempts: number; retryAfterMs: number; errorClass: string; reason: string; state: QueueConsumerState }
  | { status: "dlq"; messageId: string | null; idempotencyKey: string | null; attempt: number; maxAttempts: number; errorClass: string; reason: string; record: PipelineDlqRecord; state: QueueConsumerState }
  | { status: "quarantined"; messageId: string | null; idempotencyKey: string | null; attempt: number; maxAttempts: number; errorClass: string; reason: string; record: PipelineDlqRecord; state: QueueConsumerState };

const QUARANTINE_ERROR_CLASSES = new Set(["parse_error", "quality_error", "schema_error", "policy_error"]);

function makePipelineDlqId(stage: string, messageId: string | null, idempotencyKey: string | null, errorClass: string, reason: string): string {
  return `pd_${hashText64(`${stage}|${messageId ?? "none"}|${idempotencyKey ?? "none"}|${errorClass}|${reason.slice(0, 160)}`).slice(0, 20)}`;
}

function createDlqRecord(input: {
  stage: string;
  kind: PipelineDlqKind;
  message: QueueMessage | null;
  rawHash: string;
  messageId: string | null;
  type: string | null;
  idempotencyKey: string | null;
  attempt: number;
  maxAttempts: number;
  errorClass: string;
  reason: string;
  nowIso: string;
  existing?: PipelineDlqRecord;
}): PipelineDlqRecord {
  const reason = input.reason.slice(0, 500);
  if (input.existing) {
    return { ...input.existing, kind: input.kind, attempt: Math.max(input.existing.attempt, input.attempt), errorClass: input.errorClass, reason, lastFailedAt: input.nowIso, status: "pending" };
  }
  return {
    version: PIPELINE_DLQ_VERSION,
    dlqId: makePipelineDlqId(input.stage, input.messageId, input.idempotencyKey, input.errorClass, reason),
    stage: input.stage,
    kind: input.kind,
    messageId: input.messageId,
    type: input.type,
    idempotencyKey: input.idempotencyKey,
    attempt: input.attempt,
    maxAttempts: input.maxAttempts,
    errorClass: input.errorClass,
    reason,
    rawHash: input.rawHash,
    message: input.message,
    status: "pending",
    firstFailedAt: input.nowIso,
    lastFailedAt: input.nowIso,
    replayedAt: null,
    replayCount: 0,
    discardedAt: null,
    discardReason: null,
  };
}

function upsertDlq(state: QueueConsumerState, record: PipelineDlqRecord): QueueConsumerState {
  const idx = state.dlq.findIndex((r) => r.dlqId === record.dlqId);
  if (idx >= 0) state.dlq[idx] = record;
  else state.dlq.push(record);
  return state;
}

/**
 * Consume one at-least-once delivery:
 * - malformed/unsupported messages go straight to DLQ with a reason (no exception/crash loop, handler not called);
 * - duplicate idempotencyKey is a no-op (handler not called);
 * - parse/quality/schema policy failures go to quarantine; transient failures retry with deterministic backoff;
 * - poison messages move to DLQ after bounded maxAttempts; later deliveries are no-ops/DLQ without looping.
 */
export async function consumeQueueMessage(
  raw: unknown,
  state: QueueConsumerState,
  options: {
    stage: string;
    handler: QueueHandler;
    now?: Date;
    consumerVersion?: number;
    maxAttempts?: number;
    backoffBaseMs?: number;
    backoffMaxMs?: number;
  },
): Promise<QueueConsumeOutcome> {
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const next: QueueConsumerState = JSON.parse(JSON.stringify(state));
  const rawHash = hashText64(typeof raw === "string" ? raw : JSON.stringify(raw ?? null)).slice(0, 32);
  const parsed = parseQueueMessage(raw, { consumerVersion: options.consumerVersion });
  if (!parsed.ok) {
    const existing = next.dlq.find((r) => r.messageId === parsed.messageId && r.type === parsed.type && r.errorClass === parsed.code && r.status === "pending");
    const record = createDlqRecord({
      stage: options.stage,
      kind: "dlq",
      message: null,
      rawHash,
      messageId: parsed.messageId,
      type: parsed.type,
      idempotencyKey: parsed.idempotencyKey,
      attempt: 0,
      maxAttempts: Math.max(1, options.maxAttempts ?? DEFAULT_QUEUE_MAX_ATTEMPTS),
      errorClass: parsed.code,
      reason: parsed.reason,
      nowIso,
      existing,
    });
    upsertDlq(next, record);
    return { status: "dlq", messageId: parsed.messageId, idempotencyKey: parsed.idempotencyKey, attempt: 0, maxAttempts: record.maxAttempts, errorClass: parsed.code, reason: parsed.reason, record, state: next };
  }
  const msg = parsed.message;
  const key = msg.idempotencyKey;
  const done = next.processed[key];
  if (done) {
    return { status: "duplicate", messageId: msg.messageId, idempotencyKey: key, attempt: next.attempts[key] ?? msg.attempt, duplicateOf: done.messageId, state: next };
  }
  const maxAttempts = Math.max(1, Math.min(20, msg.maxAttempts || options.maxAttempts || DEFAULT_QUEUE_MAX_ATTEMPTS));
  const prior = next.attempts[key] ?? 0;
  if (prior >= maxAttempts) {
    // A poison message that already exhausted attempts must not spin the consumer forever.
    const existing = next.dlq.find((r) => r.idempotencyKey === key && r.stage === options.stage && r.status === "pending");
    const record = existing ?? createDlqRecord({
      stage: options.stage,
      kind: "dlq",
      message: { ...msg, payload: msg.payload },
      rawHash,
      messageId: msg.messageId,
      type: msg.type,
      idempotencyKey: key,
      attempt: prior,
      maxAttempts,
      errorClass: "max_attempts_exceeded",
      reason: `Message ${key} already exhausted ${maxAttempts} attempts`,
      nowIso,
    });
    upsertDlq(next, record);
    return { status: "dlq", messageId: msg.messageId, idempotencyKey: key, attempt: prior, maxAttempts, errorClass: record.errorClass, reason: record.reason, record, state: next };
  }
  const attempt = prior + 1;
  next.attempts[key] = attempt;
  let outcome: QueueHandlerResult;
  try {
    outcome = await options.handler(msg, { attempt, maxAttempts, stage: options.stage });
  } catch (err) {
    outcome = { ok: false, errorClass: "handler_exception", reason: (err as Error)?.message ?? "Handler threw", retryable: true };
  }
  if (outcome.ok) {
    next.processed[key] = { messageId: msg.messageId, processedAt: nowIso };
    return { status: "processed", messageId: msg.messageId, idempotencyKey: key, attempt, result: outcome.result ?? null, downgraded: parsed.message.downgraded, state: next };
  }
  const errorClass = outcome.errorClass ?? "handler_error";
  const reason = (outcome.reason || errorClass).slice(0, 500);
  const quarantine = outcome.quarantine === true || QUARANTINE_ERROR_CLASSES.has(errorClass);
  const existing = next.dlq.find((r) => r.idempotencyKey === key && r.stage === options.stage && r.status === "pending");
  if (quarantine || outcome.retryable === false) {
    const kind: PipelineDlqKind = quarantine ? "quarantine" : "dlq";
    const record = createDlqRecord({ stage: options.stage, kind, message: { ...msg, payload: msg.payload }, rawHash, messageId: msg.messageId, type: msg.type, idempotencyKey: key, attempt, maxAttempts, errorClass, reason, nowIso, existing });
    upsertDlq(next, record);
    return { status: quarantine ? "quarantined" : "dlq", messageId: msg.messageId, idempotencyKey: key, attempt, maxAttempts, errorClass, reason, record, state: next };
  }
  if (attempt >= maxAttempts) {
    const record = createDlqRecord({ stage: options.stage, kind: "dlq", message: { ...msg, payload: msg.payload }, rawHash, messageId: msg.messageId, type: msg.type, idempotencyKey: key, attempt, maxAttempts, errorClass, reason, nowIso, existing });
    upsertDlq(next, record);
    return { status: "dlq", messageId: msg.messageId, idempotencyKey: key, attempt, maxAttempts, errorClass, reason, record, state: next };
  }
  const base = Math.max(1, options.backoffBaseMs ?? DEFAULT_QUEUE_BACKOFF_BASE_MS);
  const cap = Math.max(base, options.backoffMaxMs ?? DEFAULT_QUEUE_BACKOFF_MAX_MS);
  const retryAfterMs = Math.min(cap, base * Math.pow(2, attempt - 1));
  return { status: "retry", messageId: msg.messageId, idempotencyKey: key, attempt, maxAttempts, retryAfterMs, errorClass, reason, state: next };
}

/** Replay a pending DLQ/quarantine record through a (fixed) handler; success marks it replayed, failure keeps pending and updates attempts. */
export async function replayPipelineDlqRecord(
  record: PipelineDlqRecord,
  opts: { handler: QueueHandler; now?: Date; stage?: string },
): Promise<{ record: PipelineDlqRecord; succeeded: boolean; outcome: QueueHandlerResult }> {
  const now = opts.now ?? new Date();
  const nowIso = now.toISOString();
  if (record.status === "discarded") return { record, succeeded: false, outcome: { ok: false, errorClass: "discarded_record", reason: "Cannot replay a discarded DLQ record", retryable: false } };
  if (!record.message) {
    return { record: { ...record, status: "pending", attempt: record.attempt + 1, lastFailedAt: nowIso }, succeeded: false, outcome: { ok: false, errorClass: "missing_message", reason: "Record has no replayable parsed message", retryable: false } };
  }
  const parsed = parseQueueMessage(record.message, {});
  if (!parsed.ok) {
    return { record: { ...record, status: "pending", attempt: record.attempt + 1, lastFailedAt: nowIso, errorClass: parsed.code, reason: parsed.reason }, succeeded: false, outcome: { ok: false, errorClass: parsed.code, reason: parsed.reason, retryable: false } };
  }
  let outcome: QueueHandlerResult;
  try {
    outcome = await opts.handler(parsed.message, { attempt: 1, maxAttempts: record.maxAttempts, stage: opts.stage ?? record.stage });
  } catch (err) {
    outcome = { ok: false, errorClass: "handler_exception", reason: (err as Error)?.message ?? "Handler threw", retryable: true };
  }
  if (outcome.ok) {
    return { record: { ...record, status: "replayed", replayedAt: nowIso, replayCount: record.replayCount + 1, lastFailedAt: record.lastFailedAt }, succeeded: true, outcome };
  }
  return {
    record: { ...record, status: "pending", attempt: record.attempt + 1, lastFailedAt: nowIso, replayCount: record.replayCount + 1, errorClass: outcome.errorClass ?? "handler_error", reason: outcome.reason.slice(0, 500) },
    succeeded: false,
    outcome,
  };
}

/** Admin discard: requires a documented reason; returns an error result instead of silently discarding. */
export function discardPipelineDlqRecord(record: PipelineDlqRecord, reason: string, now: Date = new Date()): { ok: true; record: PipelineDlqRecord } | { ok: false; error: string } {
  const clean = String(reason ?? "").trim();
  if (clean.length < 3) return { ok: false, error: "discard_reason_required (min 3 chars)" };
  if (record.status === "discarded") return { ok: true, record };
  return { ok: true, record: { ...record, status: "discarded", discardedAt: now.toISOString(), discardReason: clean.slice(0, 300) } };
}

export interface PipelineDlqAlert {
  code: "pipeline_dlq_depth" | "pipeline_dlq_age" | "pipeline_quarantine_pending";
  severity: "warning" | "critical";
  message: string;
  value: number;
  threshold: number;
}

export interface PipelineDlqHealthReport {
  version: string;
  generatedAt: string;
  policy: { maxPendingDepth: number; maxPendingAgeMinutes: number };
  counts: { total: number; pending: number; pendingDlq: number; pendingQuarantine: number; replayed: number; discarded: number };
  oldestPendingAgeMinutes: number | null;
  alerts: PipelineDlqAlert[];
  healthy: boolean;
  notes: string[];
}

export function evaluatePipelineDlqAlerts(
  records: PipelineDlqRecord[],
  opts: { now?: Date; maxPendingDepth?: number; maxPendingAgeMinutes?: number } = {},
): PipelineDlqHealthReport {
  const now = opts.now ?? new Date();
  const maxPendingDepth = Math.max(1, Math.floor(opts.maxPendingDepth ?? 50));
  const maxPendingAgeMinutes = Math.max(1, Math.floor(opts.maxPendingAgeMinutes ?? 60));
  const pendingRecords = records.filter((r) => r.status === "pending");
  const pendingDlq = pendingRecords.filter((r) => r.kind === "dlq");
  const pendingQuarantine = pendingRecords.filter((r) => r.kind === "quarantine");
  let oldestAge: number | null = null;
  for (const r of pendingRecords) {
    const t = Date.parse(r.firstFailedAt);
    if (!Number.isFinite(t)) continue;
    const age = Math.max(0, Math.round(((now.getTime() - t) / 60_000) * 100) / 100);
    if (oldestAge === null || age > oldestAge) oldestAge = age;
  }
  const alerts: PipelineDlqAlert[] = [];
  if (pendingRecords.length >= maxPendingDepth) {
    alerts.push({ code: "pipeline_dlq_depth", severity: pendingRecords.length >= maxPendingDepth * 2 ? "critical" : "warning", message: `Pipeline DLQ depth ${pendingRecords.length} exceeds threshold ${maxPendingDepth}.`, value: pendingRecords.length, threshold: maxPendingDepth });
  }
  if (oldestAge !== null && oldestAge >= maxPendingAgeMinutes) {
    alerts.push({ code: "pipeline_dlq_age", severity: oldestAge >= maxPendingAgeMinutes * 2 ? "critical" : "warning", message: `Oldest pending DLQ record is ${oldestAge} minutes old (threshold ${maxPendingAgeMinutes}m).`, value: oldestAge, threshold: maxPendingAgeMinutes });
  }
  if (pendingQuarantine.length > 0) {
    alerts.push({ code: "pipeline_quarantine_pending", severity: "warning", message: `${pendingQuarantine.length} poisoned/quarantine message(s) awaiting review/replay.`, value: pendingQuarantine.length, threshold: 0 });
  }
  return {
    version: PIPELINE_DLQ_VERSION,
    generatedAt: now.toISOString(),
    policy: { maxPendingDepth, maxPendingAgeMinutes },
    counts: {
      total: records.length,
      pending: pendingRecords.length,
      pendingDlq: pendingDlq.length,
      pendingQuarantine: pendingQuarantine.length,
      replayed: records.filter((r) => r.status === "replayed").length,
      discarded: records.filter((r) => r.status === "discarded").length,
    },
    oldestPendingAgeMinutes: oldestAge,
    alerts,
    healthy: alerts.length === 0,
    notes: [
      "DLQ/quarantine alerts are computed from records and are deterministic; wire to on-call delivery via observability alerts.",
      "Replay requires a fixed handler; discard requires a documented reason and should be written to the admin audit log by the caller.",
    ],
  };
}
