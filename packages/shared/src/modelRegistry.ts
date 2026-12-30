/**
 * Model registry, task routing, reproducible prompt/result caching and provider outage
 * fallback ladders (PRJ-5711, PRJ-5716, PRJ-5717).
 *
 * v1 policy: $0 paid AI/API spend. The production registry contains only deterministic
 * core entries with zero cost rates; every intelligence output is stamped with the registry
 * version, entry id, model and prompt version. Routing changes require a registered,
 * task-matching, non-retired entry. Caching is deterministic and invalidated per task/entry.
 */
import { hashText64 } from "./memeDedupe";

export const MODEL_REGISTRY_VERSION = "model-registry-v1";
export const REPRODUCIBILITY_CACHE_VERSION = "reproducibility-cache-v1";
export const FALLBACK_LADDER_VERSION = "fallback-ladder-v1";
export const BACKFILL_QUEUE_VERSION = "intelligence-backfill-queue-v1";

export type RolloutState = "active" | "shadow" | "canary" | "disabled" | "retired";

export interface ModelCostRates {
  inputPer1kUsd: number;
  outputPer1kUsd: number;
}

export interface ModelEvalScore {
  metric: string;
  value: number;
  gate: string;
  dataset: string;
}

export interface ModelRegistryEntry {
  entryId: string;
  task: string;
  provider: string;
  model: string;
  promptVersion: string;
  parameters: { temperature: number; seed: number; topP?: number; maxTokens?: number };
  costRates: ModelCostRates;
  evalScores: ModelEvalScore[];
  rolloutState: RolloutState;
  registryVersion: string;
  notes: string;
}

export interface ModelRegistry {
  version: string;
  entries: ModelRegistryEntry[];
  tasks: string[];
  policy: { paidAiEnabledV1: false; routingRequiresRegistryEntry: true; zeroCostDefaults: true };
  notes: string[];
}

export const DEFAULT_REGISTRY_ENTRIES: ModelRegistryEntry[] = [
  {
    entryId: "bias-scoring-core-v1",
    task: "bias_scoring",
    provider: "deterministic-core",
    model: "scores-v1",
    promptVersion: "rubric-v1",
    parameters: { temperature: 0, seed: 0 },
    costRates: { inputPer1kUsd: 0, outputPer1kUsd: 0 },
    evalScores: [{ metric: "anchor_accuracy", value: 1, gate: ">=0.7", dataset: "fixtures/evals/bias-eval.json" }],
    rolloutState: "active",
    registryVersion: MODEL_REGISTRY_VERSION,
    notes: "Deterministic rubric scoring; no paid model calls.",
  },
  {
    entryId: "clustering-core-v1",
    task: "clustering",
    provider: "deterministic-core",
    model: "evals-v1",
    promptVersion: "cluster-rules-v1",
    parameters: { temperature: 0, seed: 0 },
    costRates: { inputPer1kUsd: 0, outputPer1kUsd: 0 },
    evalScores: [{ metric: "pairwise_f1", value: 1, gate: ">=0.8", dataset: "fixtures/evals/golden-clusters.json" }],
    rolloutState: "active",
    registryVersion: MODEL_REGISTRY_VERSION,
    notes: "Deterministic lexical/similarity clustering.",
  },
  {
    entryId: "verification-core-v1",
    task: "verification",
    provider: "deterministic-core",
    model: "verdict-taxonomy-v1",
    promptVersion: "verdict-rules-v1",
    parameters: { temperature: 0, seed: 0 },
    costRates: { inputPer1kUsd: 0, outputPer1kUsd: 0 },
    evalScores: [{ metric: "false_label_rate", value: 0, gate: "<=0.02", dataset: "fixtures/evals/verdict-taxonomy-eval.json" }],
    rolloutState: "active",
    registryVersion: MODEL_REGISTRY_VERSION,
    notes: "Deterministic verdict taxonomy mapping; false/disputed require human sign-off.",
  },
  {
    entryId: "summarisation-core-v1",
    task: "summarisation",
    provider: "deterministic-core",
    model: "extractive-summary-v1",
    promptVersion: "summary-template-v1",
    parameters: { temperature: 0, seed: 0 },
    costRates: { inputPer1kUsd: 0, outputPer1kUsd: 0 },
    evalScores: [{ metric: "faithfulness", value: 1, gate: ">=0.95", dataset: "fixtures/evals/summary-eval.json" }],
    rolloutState: "active",
    registryVersion: MODEL_REGISTRY_VERSION,
    notes: "Extractive headline/excerpt summaries only; no invented facts.",
  },
  {
    entryId: "meme-safety-core-v1",
    task: "meme_safety",
    provider: "deterministic-core",
    model: "meme-safety-v1",
    promptVersion: "safety-rules-v1",
    parameters: { temperature: 0, seed: 0 },
    costRates: { inputPer1kUsd: 0, outputPer1kUsd: 0 },
    evalScores: [{ metric: "pass_rate", value: 1, gate: "=1", dataset: "fixtures/evals/meme-safety.json" }],
    rolloutState: "active",
    registryVersion: MODEL_REGISTRY_VERSION,
    notes: "Caption guardrail validation (no personal names, no allowed unsafe content).",
  },
  {
    entryId: "clustering-qwen3-embedding",
    task: "clustering",
    provider: "cloudflare-workers-ai",
    model: "@cf/qwen/qwen3-embedding-0.6b",
    promptVersion: "headline-and-excerpt-v1",
    parameters: { temperature: 0, seed: 0 },
    costRates: { inputPer1kUsd: 0.0000118, outputPer1kUsd: 0 },
    evalScores: [{ metric: "pairwise_f1", value: 0.981, gate: ">=0.9", dataset: "fixtures/evals/same-event-gold.json" }],
    rolloutState: "disabled",
    registryVersion: MODEL_REGISTRY_VERSION,
    notes: "Benchmarked, not in use: needs approval (ADR 0010). Scores are for the model combined with word matching.",
  },
];

export function buildModelRegistry(entries: ModelRegistryEntry[] = DEFAULT_REGISTRY_ENTRIES): ModelRegistry {
  const cloned = entries.map((e) => ({ ...e, parameters: { ...e.parameters }, costRates: { ...e.costRates }, evalScores: e.evalScores.map((s) => ({ ...s })) }));
  return {
    version: MODEL_REGISTRY_VERSION,
    entries: cloned,
    tasks: [...new Set(cloned.map((e) => e.task))].sort(),
    policy: { paidAiEnabledV1: false, routingRequiresRegistryEntry: true, zeroCostDefaults: true },
    notes: [
      "Every intelligence output must carry registryVersion, entryId, model and promptVersion provenance.",
      "Production v1 routes only to deterministic-core entries ($0 paid AI/API spend); paid entries require explicit approval and registration.",
      "Shadow/canary entries are not selected by default routes until a validated routing change is applied.",
    ],
  };
}

export interface TaskRoute {
  task: string;
  primaryEntryId: string;
  fallbackEntryIds: string[];
  queueForReplayOnFallback: boolean;
}

export const DEFAULT_TASK_ROUTES: TaskRoute[] = [
  { task: "bias_scoring", primaryEntryId: "bias-scoring-core-v1", fallbackEntryIds: [], queueForReplayOnFallback: true },
  { task: "clustering", primaryEntryId: "clustering-core-v1", fallbackEntryIds: [], queueForReplayOnFallback: true },
  { task: "verification", primaryEntryId: "verification-core-v1", fallbackEntryIds: [], queueForReplayOnFallback: true },
  { task: "summarisation", primaryEntryId: "summarisation-core-v1", fallbackEntryIds: [], queueForReplayOnFallback: true },
  { task: "meme_safety", primaryEntryId: "meme-safety-core-v1", fallbackEntryIds: [], queueForReplayOnFallback: true },
];

export type RoutingErrorCode =
  | "UNREGISTERED_ROUTE_ENTRY"
  | "ROUTE_ENTRY_TASK_MISMATCH"
  | "ROUTE_ENTRY_INACTIVE"
  | "UNROUTED_TASK"
  | "DUPLICATE_ENTRY_ID";

export interface RoutingIssue {
  code: RoutingErrorCode;
  task: string;
  entryId?: string;
  message: string;
}

export function validateRoutingTable(routes: TaskRoute[], registry: ModelRegistry = buildModelRegistry()): { valid: boolean; errors: RoutingIssue[] } {
  const errors: RoutingIssue[] = [];
  const byId = new Map<string, ModelRegistryEntry>();
  for (const e of registry.entries) {
    if (byId.has(e.entryId)) errors.push({ code: "DUPLICATE_ENTRY_ID", task: e.task, entryId: e.entryId, message: `Duplicate registry entry id ${e.entryId}` });
    byId.set(e.entryId, e);
  }
  const seenTasks = new Set<string>();
  for (const route of routes) {
    if (seenTasks.has(route.task)) errors.push({ code: "ROUTE_ENTRY_TASK_MISMATCH", task: route.task, message: `Duplicate route for task ${route.task}` });
    seenTasks.add(route.task);
    const chain = [route.primaryEntryId, ...route.fallbackEntryIds];
    if (!route.primaryEntryId) errors.push({ code: "UNREGISTERED_ROUTE_ENTRY", task: route.task, message: `Task ${route.task} has no primary entry` });
    for (const entryId of chain) {
      const entry = byId.get(entryId);
      if (!entry) {
        errors.push({ code: "UNREGISTERED_ROUTE_ENTRY", task: route.task, entryId, message: `Route for ${route.task} references unregistered entry ${entryId}` });
        continue;
      }
      if (entry.task !== route.task) {
        errors.push({ code: "ROUTE_ENTRY_TASK_MISMATCH", task: route.task, entryId, message: `Entry ${entryId} belongs to ${entry.task}, not ${route.task}` });
      }
      if (entry.rolloutState === "retired" || entry.rolloutState === "disabled") {
        errors.push({ code: "ROUTE_ENTRY_INACTIVE", task: route.task, entryId, message: `Route for ${route.task} references inactive entry ${entryId} (${entry.rolloutState})` });
      }
    }
  }
  return { valid: errors.length === 0, errors };
}

export function resolveTaskRoute(task: string, routes: TaskRoute[], registry: ModelRegistry): { route: TaskRoute; primary: ModelRegistryEntry; ladder: ModelRegistryEntry[] } | { error: RoutingIssue } {
  const route = routes.find((r) => r.task === task);
  if (!route) return { error: { code: "UNROUTED_TASK", task, message: `No task route registered for ${task}` } };
  const validation = validateRoutingTable([route], registry);
  if (!validation.valid) return { error: validation.errors[0] };
  const byId = new Map(registry.entries.map((e) => [e.entryId, e]));
  const primary = byId.get(route.primaryEntryId)!;
  const ladder = [primary, ...route.fallbackEntryIds.map((id) => byId.get(id)!)];
  return { route, primary, ladder };
}

export interface RoutingChange {
  task: string;
  entryId: string;
  reason: string;
}

export interface RoutingAuditEvent {
  at: string;
  task: string;
  fromEntryId: string;
  toEntryId: string;
  reason: string;
  registryVersion: string;
}

export function applyRoutingChange(
  routes: TaskRoute[],
  change: RoutingChange,
  registry: ModelRegistry = buildModelRegistry(),
  now: Date = new Date(),
): { ok: true; routes: TaskRoute[]; audit: RoutingAuditEvent } | { ok: false; error: RoutingIssue } {
  const entry = registry.entries.find((e) => e.entryId === change.entryId);
  if (!entry) {
    return { ok: false, error: { code: "UNREGISTERED_ROUTE_ENTRY", task: change.task, entryId: change.entryId, message: `Cannot route ${change.task} to unregistered entry ${change.entryId}` } };
  }
  if (entry.task !== change.task) {
    return { ok: false, error: { code: "ROUTE_ENTRY_TASK_MISMATCH", task: change.task, entryId: change.entryId, message: `Cannot route ${change.task} to entry for ${entry.task}` } };
  }
  if (entry.rolloutState === "retired" || entry.rolloutState === "disabled") {
    return { ok: false, error: { code: "ROUTE_ENTRY_INACTIVE", task: change.task, entryId: change.entryId, message: `Cannot route ${change.task} to inactive entry ${entry.entryId} (${entry.rolloutState})` } };
  }
  const current = routes.find((r) => r.task === change.task);
  const fromEntryId = current?.primaryEntryId ?? "";
  const nextRoutes = routes.map((r) => ({ ...r, fallbackEntryIds: [...r.fallbackEntryIds] }));
  if (current) {
    const idx = nextRoutes.findIndex((r) => r.task === change.task);
    const fallback = [fromEntryId, ...current.fallbackEntryIds].filter((id, i, a) => id && id !== change.entryId && a.indexOf(id) === i);
    nextRoutes[idx] = { ...current, primaryEntryId: change.entryId, fallbackEntryIds: fallback };
  } else {
    nextRoutes.push({ task: change.task, primaryEntryId: change.entryId, fallbackEntryIds: [], queueForReplayOnFallback: true });
  }
  return {
    ok: true,
    routes: nextRoutes,
    audit: { at: now.toISOString(), task: change.task, fromEntryId, toEntryId: change.entryId, reason: change.reason.trim(), registryVersion: registry.version },
  };
}

/** Stable JSON stringification for deterministic hashing. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(",")}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`)
    .join(",")}}`;
}

export interface ModelOutputProvenance {
  registryVersion: string;
  entryId: string;
  task: string;
  provider: string;
  model: string;
  promptVersion: string;
  parameters: Record<string, unknown>;
  inputHash: string;
  timestamp: string;
  confidence: number;
}

export function stampModelProvenance(
  entry: ModelRegistryEntry,
  input: unknown,
  opts: { timestamp?: string; confidence?: number } = {},
): ModelOutputProvenance {
  const confidence = typeof opts.confidence === "number" && Number.isFinite(opts.confidence) ? Math.max(0, Math.min(1, opts.confidence)) : 1;
  return {
    registryVersion: entry.registryVersion || MODEL_REGISTRY_VERSION,
    entryId: entry.entryId,
    task: entry.task,
    provider: entry.provider,
    model: entry.model,
    promptVersion: entry.promptVersion,
    parameters: { ...entry.parameters },
    inputHash: hashText64(canonicalJson(input)).slice(0, 32),
    timestamp: opts.timestamp ?? new Date().toISOString(),
    confidence,
  };
}

// ---------------- Reproducible output cache (PRJ-5717) ----------------

export interface CacheRecord {
  cacheKey: string;
  task: string;
  entryId: string;
  provider: string;
  model: string;
  promptVersion: string;
  registryVersion: string;
  inputHash: string;
  outputHash: string;
  output: unknown;
  provenance: ModelOutputProvenance;
  createdAt: string;
  hitCount: number;
}

export interface ReproducibilityCache {
  version: string;
  records: Record<string, CacheRecord>;
}

export function createReproducibilityCache(): ReproducibilityCache {
  return { version: REPRODUCIBILITY_CACHE_VERSION, records: {} };
}

export function computeCacheKey(entry: ModelRegistryEntry, input: unknown): string {
  const material = canonicalJson({
    registryVersion: entry.registryVersion || MODEL_REGISTRY_VERSION,
    entryId: entry.entryId,
    task: entry.task,
    model: entry.model,
    promptVersion: entry.promptVersion,
    parameters: entry.parameters,
    input,
  });
  return `cache_${hashText64(material).slice(0, 32)}`;
}

export function getCachedResult(cache: ReproducibilityCache, key: string): { hit: true; record: CacheRecord } | { hit: false } {
  const rec = cache.records[key];
  if (!rec) return { hit: false };
  rec.hitCount += 1;
  return { hit: true, record: JSON.parse(JSON.stringify(rec)) as CacheRecord };
}

export function setCachedResult(cache: ReproducibilityCache, entry: ModelRegistryEntry, input: unknown, output: unknown, provenance: ModelOutputProvenance): CacheRecord {
  const key = computeCacheKey(entry, input);
  const record: CacheRecord = {
    cacheKey: key,
    task: entry.task,
    entryId: entry.entryId,
    provider: entry.provider,
    model: entry.model,
    promptVersion: entry.promptVersion,
    registryVersion: entry.registryVersion || MODEL_REGISTRY_VERSION,
    inputHash: provenance.inputHash,
    outputHash: hashText64(canonicalJson(output)).slice(0, 32),
    output: JSON.parse(JSON.stringify(output ?? null)),
    provenance: { ...provenance, parameters: { ...provenance.parameters } },
    createdAt: provenance.timestamp,
    hitCount: 0,
  };
  cache.records[key] = record;
  return record;
}

/**
 * Invalidate cached outputs for a changed registry entry without touching unrelated tasks/entries.
 * Prompt/model/parameter/rollout changes invalidate all records for that entry (across old prompts);
 * task rename or provider change is also scoped to the entry's task.
 */
export function invalidateCacheForEntryChange(
  cache: ReproducibilityCache,
  previous: Pick<ModelRegistryEntry, "entryId" | "task" | "provider" | "model" | "promptVersion" | "parameters" | "rolloutState">,
  next: Pick<ModelRegistryEntry, "entryId" | "task" | "provider" | "model" | "promptVersion" | "parameters" | "rolloutState">,
): { invalidatedKeys: string[]; keptKeys: string[]; reason: string | null } {
  const changed: string[] = [];
  if (previous.promptVersion !== next.promptVersion) changed.push("promptVersion");
  if (previous.model !== next.model) changed.push("model");
  if (previous.provider !== next.provider) changed.push("provider");
  if (canonicalJson(previous.parameters) !== canonicalJson(next.parameters)) changed.push("parameters");
  if (previous.rolloutState !== next.rolloutState) changed.push("rolloutState");
  if (previous.task !== next.task) changed.push("task");
  if (previous.entryId !== next.entryId) changed.push("entryId");
  if (changed.length === 0) {
    return { invalidatedKeys: [], keptKeys: Object.keys(cache.records).sort(), reason: null };
  }
  const invalidatedKeys: string[] = [];
  const keptKeys: string[] = [];
  const affectedTasks = new Set([previous.task, next.task]);
  const affectedEntries = new Set([previous.entryId, next.entryId]);
  for (const key of Object.keys(cache.records)) {
    const rec = cache.records[key];
    if (affectedTasks.has(rec.task) && affectedEntries.has(rec.entryId)) {
      delete cache.records[key];
      invalidatedKeys.push(key);
    } else {
      keptKeys.push(key);
    }
  }
  invalidatedKeys.sort();
  keptKeys.sort();
  return { invalidatedKeys, keptKeys, reason: `changed:${changed.join(",")}` };
}

// ---------------- Circuit breaker + fallback ladder + backfill queue (PRJ-5716) ----------------

export interface CircuitBreakerPolicy {
  failureThreshold: number;
  resetMs: number;
}

export const DEFAULT_CIRCUIT_BREAKER_POLICY: CircuitBreakerPolicy = { failureThreshold: 2, resetMs: 30_000 };

export class ProviderCircuitBreaker {
  readonly policy: CircuitBreakerPolicy;
  private failures = new Map<string, number>();
  private openUntil = new Map<string, number>();

  constructor(policy: Partial<CircuitBreakerPolicy> = {}) {
    this.policy = {
      failureThreshold: Math.max(1, Math.floor(policy.failureThreshold ?? DEFAULT_CIRCUIT_BREAKER_POLICY.failureThreshold)),
      resetMs: Math.max(1, Math.floor(policy.resetMs ?? DEFAULT_CIRCUIT_BREAKER_POLICY.resetMs)),
    };
  }

  canAttempt(provider: string, now: Date): boolean {
    const until = this.openUntil.get(provider);
    if (until === undefined) return true;
    if (now.getTime() >= until) {
      // Half-open: allow one probe by clearing the timer; a new failure re-opens immediately.
      this.openUntil.delete(provider);
      this.failures.set(provider, this.policy.failureThreshold - 1);
      return true;
    }
    return false;
  }

  recordFailure(provider: string, now: Date): { opened: boolean; failures: number } {
    const failures = (this.failures.get(provider) ?? 0) + 1;
    this.failures.set(provider, failures);
    const opened = failures >= this.policy.failureThreshold;
    if (opened) this.openUntil.set(provider, now.getTime() + this.policy.resetMs);
    return { opened, failures };
  }

  recordSuccess(provider: string): void {
    this.failures.delete(provider);
    this.openUntil.delete(provider);
  }

  snapshot(now: Date): { policy: CircuitBreakerPolicy; providers: Record<string, { failures: number; open: boolean; openUntil: string | null }> } {
    const providers: Record<string, { failures: number; open: boolean; openUntil: string | null }> = {};
    const names = new Set([...this.failures.keys(), ...this.openUntil.keys()]);
    for (const p of names) {
      const until = this.openUntil.get(p);
      providers[p] = {
        failures: this.failures.get(p) ?? 0,
        open: until !== undefined && now.getTime() < until,
        openUntil: until !== undefined ? new Date(until).toISOString() : null,
      };
    }
    return { policy: { ...this.policy }, providers };
  }
}

export interface RegisteredExecutorOutput {
  output: unknown;
  confidence?: number;
  inputTokens?: number;
  outputTokens?: number;
}

export type RegisteredExecutor = (entry: ModelRegistryEntry, ctx: { task: string; input: unknown; attempt: number; now: Date }) => RegisteredExecutorOutput | Promise<RegisteredExecutorOutput>;

export interface IntelligenceTaskResult {
  version: string;
  task: string;
  served: boolean;
  output: unknown;
  outputHash: string | null;
  cacheKey: string;
  source: "cache" | "model" | "fallback" | "none";
  cacheHit: boolean;
  degraded: boolean;
  degradedFlags: string[];
  provenance: ModelOutputProvenance | null;
  attemptedEntries: { entryId: string; status: "success" | "error" | "circuit_open" | "no_executor"; error?: string }[];
  estimatedCostUsd: number;
  cacheSavedUsd: number;
  queuedBackfillJobId: string | null;
}

export interface PendingIntelligenceJob {
  jobId: string;
  idempotencyKey: string;
  task: string;
  inputHash: string;
  input: unknown;
  primaryEntryId: string;
  fallbackEntryId: string;
  reason: string;
  status: "queued" | "completed" | "duplicate";
  createdAt: string;
  completedAt: string | null;
  attempts: number;
  outputHash: string | null;
}

export interface PendingIntelligenceQueue {
  version: string;
  jobs: PendingIntelligenceJob[];
}

export function createPendingIntelligenceQueue(): PendingIntelligenceQueue {
  return { version: BACKFILL_QUEUE_VERSION, jobs: [] };
}

export function makeBackfillJobId(task: string, inputHash: string, primaryEntryId: string): string {
  return `bf_${hashText64(`${task}|${inputHash}|${primaryEntryId}`).slice(0, 20)}`;
}

export function enqueueBackfillJob(
  queue: PendingIntelligenceQueue,
  input: { task: string; input: unknown; primaryEntryId: string; fallbackEntryId: string; reason: string; now: Date },
): { job: PendingIntelligenceJob; duplicate: boolean } {
  const inputHash = hashText64(canonicalJson(input.input)).slice(0, 32);
  const idempotencyKey = `${input.task}:${inputHash}:${input.primaryEntryId}`;
  const existing = queue.jobs.find((j) => j.idempotencyKey === idempotencyKey && j.status !== "duplicate");
  if (existing) return { job: existing, duplicate: true };
  const job: PendingIntelligenceJob = {
    jobId: makeBackfillJobId(input.task, inputHash, input.primaryEntryId),
    idempotencyKey,
    task: input.task,
    inputHash,
    input: JSON.parse(JSON.stringify(input.input ?? null)),
    primaryEntryId: input.primaryEntryId,
    fallbackEntryId: input.fallbackEntryId,
    reason: input.reason.slice(0, 300),
    status: "queued",
    createdAt: input.now.toISOString(),
    completedAt: null,
    attempts: 0,
    outputHash: null,
  };
  queue.jobs.push(job);
  return { job, duplicate: false };
}

function estimateCostUsd(entry: ModelRegistryEntry, out: RegisteredExecutorOutput): number {
  const inTok = Number.isFinite(out.inputTokens) && out.inputTokens! > 0 ? out.inputTokens! : 0;
  const outTok = Number.isFinite(out.outputTokens) && out.outputTokens! > 0 ? out.outputTokens! : 0;
  const cost = (inTok / 1000) * entry.costRates.inputPer1kUsd + (outTok / 1000) * entry.costRates.outputPer1kUsd;
  return Math.round(cost * 1_000_000) / 1_000_000;
}

export async function runIntelligenceTask(input: {
  task: string;
  input: unknown;
  registry?: ModelRegistry;
  routes?: TaskRoute[];
  cache?: ReproducibilityCache;
  queue?: PendingIntelligenceQueue;
  circuit?: ProviderCircuitBreaker;
  execute: Record<string, RegisteredExecutor>;
  now?: Date;
}): Promise<IntelligenceTaskResult> {
  const registry = input.registry ?? buildModelRegistry();
  const routes = input.routes ?? DEFAULT_TASK_ROUTES;
  const cache = input.cache ?? createReproducibilityCache();
  const queue = input.queue ?? createPendingIntelligenceQueue();
  const circuit = input.circuit ?? new ProviderCircuitBreaker();
  const now = input.now ?? new Date();
  const resolved = resolveTaskRoute(input.task, routes, registry);
  if ("error" in resolved) {
    return {
      version: FALLBACK_LADDER_VERSION,
      task: input.task,
      served: false,
      output: null,
      outputHash: null,
      cacheKey: "",
      source: "none",
      cacheHit: false,
      degraded: true,
      degradedFlags: [`route_error:${resolved.error.code}`],
      provenance: null,
      attemptedEntries: [],
      estimatedCostUsd: 0,
      cacheSavedUsd: 0,
      queuedBackfillJobId: null,
    };
  }
  const { route, primary, ladder } = resolved;
  const cacheKey = computeCacheKey(primary, input.input);
  const cached = getCachedResult(cache, cacheKey);
  if (cached.hit) {
    return {
      version: FALLBACK_LADDER_VERSION,
      task: input.task,
      served: true,
      output: cached.record.output,
      outputHash: cached.record.outputHash,
      cacheKey,
      source: "cache",
      cacheHit: true,
      degraded: false,
      degradedFlags: [],
      provenance: cached.record.provenance,
      attemptedEntries: [],
      estimatedCostUsd: 0,
      cacheSavedUsd: 0,
      queuedBackfillJobId: null,
    };
  }
  const attempted: IntelligenceTaskResult["attemptedEntries"] = [];
  const degradedFlags: string[] = [];
  let anyCircuitOpen = false;
  for (const entry of ladder) {
    if (!circuit.canAttempt(entry.provider, now)) {
      attempted.push({ entryId: entry.entryId, status: "circuit_open" });
      degradedFlags.push(`circuit_open:${entry.provider}`);
      anyCircuitOpen = true;
      continue;
    }
    const executor = input.execute[entry.entryId];
    if (!executor) {
      attempted.push({ entryId: entry.entryId, status: "no_executor" });
      continue;
    }
    try {
      const out = await executor(entry, { task: input.task, input: input.input, attempt: 1, now });
      circuit.recordSuccess(entry.provider);
      const provenance = stampModelProvenance(entry, input.input, { timestamp: now.toISOString(), confidence: out.confidence });
      const outputHash = hashText64(canonicalJson(out.output)).slice(0, 32);
      const estimatedCostUsd = estimateCostUsd(entry, out);
      attempted.push({ entryId: entry.entryId, status: "success" });
      if (entry.entryId === primary.entryId) {
        setCachedResult(cache, primary, input.input, out.output, provenance);
        return {
          version: FALLBACK_LADDER_VERSION,
          task: input.task,
          served: true,
          output: out.output,
          outputHash,
          cacheKey,
          source: "model",
          cacheHit: false,
          degraded: degradedFlags.length > 0,
          degradedFlags,
          provenance,
          attemptedEntries: attempted,
          estimatedCostUsd,
          cacheSavedUsd: 0,
          queuedBackfillJobId: null,
        };
      }
      // Fallback entry served: flag degraded and queue primary recovery (deduplicated).
      degradedFlags.push(`fallback_used:${input.task}:${entry.entryId}`);
      let queuedJobId: string | null = null;
      if (route.queueForReplayOnFallback) {
        const enq = enqueueBackfillJob(queue, { task: input.task, input: input.input, primaryEntryId: primary.entryId, fallbackEntryId: entry.entryId, reason: degradedFlags.join(","), now });
        queuedJobId = enq.job.jobId;
        degradedFlags.push(`queued_backfill:${enq.job.jobId}`);
      }
      return {
        version: FALLBACK_LADDER_VERSION,
        task: input.task,
        served: true,
        output: out.output,
        outputHash,
        cacheKey,
        source: "fallback",
        cacheHit: false,
        degraded: true,
        degradedFlags,
        provenance,
        attemptedEntries: attempted,
        estimatedCostUsd,
        cacheSavedUsd: 0,
        queuedBackfillJobId: queuedJobId,
      };
    } catch (err) {
      const message = (err as Error)?.message ?? "executor failed";
      const cb = circuit.recordFailure(entry.provider, now);
      if (cb.opened) degradedFlags.push(`circuit_opened:${entry.provider}`);
      attempted.push({ entryId: entry.entryId, status: "error", error: message });
    }
  }
  return {
    version: FALLBACK_LADDER_VERSION,
    task: input.task,
    served: false,
    output: null,
    outputHash: null,
    cacheKey,
    source: "none",
    cacheHit: false,
    degraded: true,
    degradedFlags: [...degradedFlags, `all_providers_failed:${input.task}`, ...(anyCircuitOpen ? ["circuit_open"] : [])],
    provenance: null,
    attemptedEntries: attempted,
    estimatedCostUsd: 0,
    cacheSavedUsd: 0,
    queuedBackfillJobId: null,
  };
}

export interface BackfillRecoverySummary {
  version: string;
  processedJobIds: string[];
  skippedJobIds: string[];
  failedJobIds: string[];
  duplicateJobIds: string[];
  executorCalls: number;
}

/** Recover queued intelligence jobs in order, deduplicated by idempotency key; completed jobs are skipped. */
export async function recoverBackfillQueue(input: {
  queue: PendingIntelligenceQueue;
  cache: ReproducibilityCache;
  registry?: ModelRegistry;
  execute: Record<string, RegisteredExecutor>;
  circuit?: ProviderCircuitBreaker;
  now?: Date;
}): Promise<BackfillRecoverySummary> {
  const registry = input.registry ?? buildModelRegistry();
  const circuit = input.circuit ?? new ProviderCircuitBreaker();
  const now = input.now ?? new Date();
  const summary: BackfillRecoverySummary = {
    version: BACKFILL_QUEUE_VERSION,
    processedJobIds: [],
    skippedJobIds: [],
    failedJobIds: [],
    duplicateJobIds: [],
    executorCalls: 0,
  };
  const byId = new Map(registry.entries.map((e) => [e.entryId, e]));
  const seenKeys = new Set<string>();
  for (const job of input.queue.jobs) {
    if (job.status === "completed" || job.status === "duplicate") {
      summary.skippedJobIds.push(job.jobId);
      continue;
    }
    if (seenKeys.has(job.idempotencyKey)) {
      job.status = "duplicate";
      summary.duplicateJobIds.push(job.jobId);
      continue;
    }
    seenKeys.add(job.idempotencyKey);
    const entry = byId.get(job.primaryEntryId);
    const executor = input.execute[job.primaryEntryId];
    if (!entry || !executor || !circuit.canAttempt(entry.provider, now)) {
      summary.failedJobIds.push(job.jobId);
      continue;
    }
    job.attempts += 1;
    summary.executorCalls += 1;
    try {
      const out = await executor(entry, { task: job.task, input: job.input, attempt: job.attempts, now });
      circuit.recordSuccess(entry.provider);
      const provenance = stampModelProvenance(entry, job.input, { timestamp: now.toISOString(), confidence: out.confidence });
      const cached = setCachedResult(input.cache, entry, job.input, out.output, provenance);
      job.status = "completed";
      job.completedAt = now.toISOString();
      job.outputHash = cached.outputHash;
      summary.processedJobIds.push(job.jobId);
    } catch {
      circuit.recordFailure(entry.provider, now);
      summary.failedJobIds.push(job.jobId);
    }
  }
  return summary;
}
