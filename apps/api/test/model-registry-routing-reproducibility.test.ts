import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  MODEL_REGISTRY_VERSION,
  REPRODUCIBILITY_CACHE_VERSION,
  FALLBACK_LADDER_VERSION,
  BACKFILL_QUEUE_VERSION,
  DEFAULT_REGISTRY_ENTRIES,
  DEFAULT_TASK_ROUTES,
  buildModelRegistry,
  validateRoutingTable,
  applyRoutingChange,
  resolveTaskRoute,
  stampModelProvenance,
  computeCacheKey,
  createReproducibilityCache,
  getCachedResult,
  invalidateCacheForEntryChange,
  ProviderCircuitBreaker,
  createPendingIntelligenceQueue,
  runIntelligenceTask,
  recoverBackfillQueue,
  canonicalJson,
  type ModelRegistry,
  type ModelRegistryEntry,
  type TaskRoute,
} from "@biaslens/shared";
import { createSandbox, SANDBOX_NOW_ISO } from "../src/sandbox";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const NOW = new Date(SANDBOX_NOW_ISO);

const paidPrimary = (): ModelRegistryEntry => ({
  entryId: "bias-llm-primary",
  task: "bias_scoring",
  provider: "example-llm",
  model: "example-model-v2",
  promptVersion: "bias-prompt-v2",
  parameters: { temperature: 0, seed: 42, maxTokens: 200 },
  costRates: { inputPer1kUsd: 0.01, outputPer1kUsd: 0.02 },
  evalScores: [{ metric: "anchor_accuracy", value: 0.9, gate: ">=0.7", dataset: "fixtures/evals/bias-eval.json" }],
  rolloutState: "active",
  registryVersion: MODEL_REGISTRY_VERSION,
  notes: "Test-only simulated paid provider (not in production registry).",
});

describe("Model registry, routing and provenance (PRJ-5711)", () => {
  it("ships a deterministic zero-cost production registry with active entries and valid routes", () => {
    expect(MODEL_REGISTRY_VERSION).toBe("model-registry-v1");
    const registry = buildModelRegistry();
    expect(registry.version).toBe(MODEL_REGISTRY_VERSION);
    expect(registry.policy).toEqual({ paidAiEnabledV1: false, routingRequiresRegistryEntry: true, zeroCostDefaults: true });
    const active = registry.entries.filter((e) => e.rolloutState !== "disabled");
    expect(active).toHaveLength(5);
    expect(registry.entries.map((e) => e.entryId)).toEqual(DEFAULT_REGISTRY_ENTRIES.map((e) => e.entryId));
    expect(registry.tasks).toEqual(["bias_scoring", "clustering", "meme_safety", "summarisation", "verification"]);
    // A benchmarked model waits for approval and cannot be routed to.
    expect(registry.entries.filter((e) => e.rolloutState === "disabled").map((e) => e.entryId)).toEqual(["clustering-qwen3-embedding"]);
    expect(applyRoutingChange(DEFAULT_TASK_ROUTES, { task: "clustering", entryId: "clustering-qwen3-embedding", reason: "not approved" }, registry, NOW)).toMatchObject({ ok: false, error: { code: "ROUTE_ENTRY_INACTIVE" } });
    for (const e of active) {
      expect(e.rolloutState).toBe("active");
      expect(e.provider).toBe("deterministic-core");
      expect(e.costRates).toEqual({ inputPer1kUsd: 0, outputPer1kUsd: 0 });
      expect(e.registryVersion).toBe(MODEL_REGISTRY_VERSION);
      expect(e.promptVersion.length).toBeGreaterThan(2);
      expect(e.evalScores.length).toBeGreaterThan(0);
    }
    expect(validateRoutingTable(DEFAULT_TASK_ROUTES, registry)).toEqual({ valid: true, errors: [] });
    for (const route of DEFAULT_TASK_ROUTES) {
      const resolved = resolveTaskRoute(route.task, DEFAULT_TASK_ROUTES, registry);
      expect("error" in resolved).toBe(false);
      if (!("error" in resolved)) expect(resolved.ladder.map((e) => e.entryId)).toEqual([route.primaryEntryId, ...route.fallbackEntryIds]);
    }
    expect(resolveTaskRoute("unknown_task", DEFAULT_TASK_ROUTES, registry)).toMatchObject({ error: { code: "UNROUTED_TASK" } });
  });

  it("rejects routing to unregistered/mismatched/inactive entries and audits valid routing changes", () => {
    const registry = buildModelRegistry();
    const unregistered = applyRoutingChange(DEFAULT_TASK_ROUTES, { task: "bias_scoring", entryId: "not-registered", reason: "typo" }, registry, NOW);
    expect(unregistered).toMatchObject({ ok: false, error: { code: "UNREGISTERED_ROUTE_ENTRY", entryId: "not-registered" } });
    const mismatch = applyRoutingChange(DEFAULT_TASK_ROUTES, { task: "bias_scoring", entryId: "clustering-core-v1", reason: "wrong task" }, registry, NOW);
    expect(mismatch).toMatchObject({ ok: false, error: { code: "ROUTE_ENTRY_TASK_MISMATCH" } });
    const inactiveRegistry = buildModelRegistry([...DEFAULT_REGISTRY_ENTRIES, { ...paidPrimary(), rolloutState: "disabled" }]);
    const inactive = applyRoutingChange(DEFAULT_TASK_ROUTES, { task: "bias_scoring", entryId: "bias-llm-primary", reason: "disabled" }, inactiveRegistry, NOW);
    expect(inactive).toMatchObject({ ok: false, error: { code: "ROUTE_ENTRY_INACTIVE" } });
    const invalidTable = validateRoutingTable([{ task: "bias_scoring", primaryEntryId: "ghost", fallbackEntryIds: [], queueForReplayOnFallback: true }], registry);
    expect(invalidTable.valid).toBe(false);
    expect(invalidTable.errors[0]).toMatchObject({ code: "UNREGISTERED_ROUTE_ENTRY", entryId: "ghost" });

    const activeRegistry = buildModelRegistry([...DEFAULT_REGISTRY_ENTRIES, paidPrimary()]);
    const changed = applyRoutingChange(DEFAULT_TASK_ROUTES, { task: "bias_scoring", entryId: "bias-llm-primary", reason: "approved canary" }, activeRegistry, NOW);
    expect(changed.ok).toBe(true);
    if (changed.ok) {
      expect(changed.routes.find((r) => r.task === "bias_scoring")).toMatchObject({ primaryEntryId: "bias-llm-primary", fallbackEntryIds: ["bias-scoring-core-v1"] });
      expect(changed.audit).toEqual({ at: NOW.toISOString(), task: "bias_scoring", fromEntryId: "bias-scoring-core-v1", toEntryId: "bias-llm-primary", reason: "approved canary", registryVersion: MODEL_REGISTRY_VERSION });
      expect(validateRoutingTable(changed.routes, activeRegistry).valid).toBe(true);
      // Other routes untouched.
      expect(changed.routes.find((r) => r.task === "clustering")).toEqual(DEFAULT_TASK_ROUTES.find((r) => r.task === "clustering"));
    }
  });

  it("stamps every intelligence output provenance with registry/model/prompt version and input hash", () => {
    const entry = DEFAULT_REGISTRY_ENTRIES[0];
    const p1 = stampModelProvenance(entry, { headline: "A headline", excerpt: "Text" }, { timestamp: NOW.toISOString(), confidence: 0.87 });
    expect(p1).toMatchObject({
      registryVersion: MODEL_REGISTRY_VERSION,
      entryId: "bias-scoring-core-v1",
      task: "bias_scoring",
      provider: "deterministic-core",
      model: "scores-v1",
      promptVersion: "rubric-v1",
      parameters: { temperature: 0, seed: 0 },
      timestamp: NOW.toISOString(),
      confidence: 0.87,
    });
    expect(p1.inputHash).toMatch(/^[a-z0-9]{16}$/);
    // Key order independent canonical hash; value changes hash; confidence clamped.
    const p2 = stampModelProvenance(entry, { excerpt: "Text", headline: "A headline" }, { timestamp: NOW.toISOString(), confidence: 0.87 });
    expect(p2.inputHash).toBe(p1.inputHash);
    expect(stampModelProvenance(entry, { headline: "Different" }, { timestamp: NOW.toISOString() }).inputHash).not.toBe(p1.inputHash);
    expect(stampModelProvenance(entry, {}, { confidence: 5 }).confidence).toBe(1);
    expect(stampModelProvenance(entry, {}, { confidence: -1 }).confidence).toBe(0);
    expect(canonicalJson({ b: 1, a: [2, { d: 4, c: 3 }], skipped: undefined })).toBe('{"a":[2,{"c":3,"d":4}],"b":1}');
  });
});

describe("Reproducible output cache and precise invalidation (PRJ-5717)", () => {
  it("returns identical cached outputs for repeat runs and only executes once", async () => {
    expect(REPRODUCIBILITY_CACHE_VERSION).toBe("reproducibility-cache-v1");
    const cache = createReproducibilityCache();
    expect(cache.version).toBe(REPRODUCIBILITY_CACHE_VERSION);
    let calls = 0;
    const execute = {
      "bias-scoring-core-v1": () => {
        calls++;
        return { output: { score: 0.42, label: "centre" }, confidence: 0.9 };
      },
    };
    const first = await runIntelligenceTask({ task: "bias_scoring", input: { headline: "Same headline", excerpt: "Same text" }, cache, execute, now: NOW });
    expect(first).toMatchObject({ served: true, source: "model", cacheHit: false, degraded: false, queuedBackfillJobId: null });
    expect(first.output).toEqual({ score: 0.42, label: "centre" });
    expect(first.provenance).toMatchObject({ registryVersion: MODEL_REGISTRY_VERSION, entryId: "bias-scoring-core-v1", model: "scores-v1", promptVersion: "rubric-v1", confidence: 0.9 });
    expect(first.outputHash).toMatch(/^[a-z0-9]{16}$/);
    expect(calls).toBe(1);
    const second = await runIntelligenceTask({ task: "bias_scoring", input: { headline: "Same headline", excerpt: "Same text" }, cache, execute, now: new Date(NOW.getTime() + 60_000) });
    expect(second).toMatchObject({ served: true, source: "cache", cacheHit: true, degraded: false, outputHash: first.outputHash, output: first.output });
    expect(second.provenance).toEqual(first.provenance); // cached provenance timestamp preserved => reproducible
    expect(calls).toBe(1);
    const hit = getCachedResult(cache, first.cacheKey);
    expect(hit.hit).toBe(true);
    if (hit.hit) expect(hit.record.hitCount).toBe(2);
    // Different input misses cache and executes again.
    const other = await runIntelligenceTask({ task: "bias_scoring", input: { headline: "Other headline" }, cache, execute, now: NOW });
    expect(other.cacheHit).toBe(false);
    expect(calls).toBe(2);
  });

  it("invalidates only affected task/entry caches on prompt/model changes and re-runs with new provenance", async () => {
    const cache = createReproducibilityCache();
    const calls = { bias: 0, cluster: 0 };
    const exec = {
      "bias-scoring-core-v1": () => ({ output: { bias: 0.1 }, confidence: 0.8 }),
      "clustering-core-v1": () => ({ output: { cluster: "c1" }, confidence: 1 }),
    };
    const biasInput = { headline: "Story" };
    const clusterInput = { headline: "Story" };
    const b1 = await runIntelligenceTask({ task: "bias_scoring", input: biasInput, cache, execute: { "bias-scoring-core-v1": () => { calls.bias++; return exec["bias-scoring-core-v1"](); } }, now: NOW });
    const c1 = await runIntelligenceTask({ task: "clustering", input: clusterInput, cache, execute: { "clustering-core-v1": () => { calls.cluster++; return exec["clustering-core-v1"](); } }, now: NOW });
    expect(Object.keys(cache.records)).toHaveLength(2);
    const oldEntry = DEFAULT_REGISTRY_ENTRIES[0];
    const unchanged = invalidateCacheForEntryChange(cache, oldEntry, { ...oldEntry });
    expect(unchanged.invalidatedKeys).toEqual([]);
    expect(unchanged.reason).toBeNull();
    const newEntry = { ...oldEntry, promptVersion: "rubric-v2" };
    const inv = invalidateCacheForEntryChange(cache, oldEntry, newEntry);
    expect(inv.reason).toBe("changed:promptVersion");
    expect(inv.invalidatedKeys).toEqual([b1.cacheKey]);
    expect(inv.keptKeys).toEqual([c1.cacheKey]);
    expect(cache.records[b1.cacheKey]).toBeUndefined();
    expect(cache.records[c1.cacheKey]).toBeDefined();
    // Clustering task cache still hits.
    const c2 = await runIntelligenceTask({ task: "clustering", input: clusterInput, cache, execute: { "clustering-core-v1": () => { calls.cluster++; return exec["clustering-core-v1"](); } }, now: NOW });
    expect(c2.cacheHit).toBe(true);
    expect(calls.cluster).toBe(1);
    // Changed registry entry yields new cache key and new prompt provenance.
    const registry2 = buildModelRegistry([newEntry, ...DEFAULT_REGISTRY_ENTRIES.slice(1)]);
    expect(computeCacheKey(newEntry, biasInput)).not.toBe(b1.cacheKey);
    const b2 = await runIntelligenceTask({ task: "bias_scoring", input: biasInput, registry: registry2, cache, execute: { "bias-scoring-core-v1": () => { calls.bias++; return { output: { bias: 0.15 }, confidence: 0.85 }; } }, now: NOW });
    expect(b2.cacheHit).toBe(false);
    expect(b2.provenance?.promptVersion).toBe("rubric-v2");
    expect(calls.bias).toBe(2);
    // Model/parameter/provider changes also detected.
    expect(invalidateCacheForEntryChange(cache, newEntry, { ...newEntry, model: "scores-v2" }).reason).toBe("changed:model");
    expect(invalidateCacheForEntryChange(cache, newEntry, { ...newEntry, parameters: { temperature: 0, seed: 1 } }).reason).toBe("changed:parameters");
    expect(invalidateCacheForEntryChange(cache, newEntry, { ...newEntry, provider: "other" }).reason).toBe("changed:provider");
  });
});

describe("Provider outage fallback ladder, circuit breaker and backfill recovery (PRJ-5716)", () => {
  it("serves fallback with degraded flags, opens circuit after threshold, queues one deduped job and recovers without duplicates", async () => {
    expect(FALLBACK_LADDER_VERSION).toBe("fallback-ladder-v1");
    expect(BACKFILL_QUEUE_VERSION).toBe("intelligence-backfill-queue-v1");
    const registry: ModelRegistry = buildModelRegistry([...DEFAULT_REGISTRY_ENTRIES, paidPrimary()]);
    const routes: TaskRoute[] = [
      { task: "bias_scoring", primaryEntryId: "bias-llm-primary", fallbackEntryIds: ["bias-scoring-core-v1"], queueForReplayOnFallback: true },
      ...DEFAULT_TASK_ROUTES.filter((r) => r.task !== "bias_scoring"),
    ];
    expect(validateRoutingTable(routes, registry).valid).toBe(true);
    const cache = createReproducibilityCache();
    const queue = createPendingIntelligenceQueue();
    const circuit = new ProviderCircuitBreaker({ failureThreshold: 2, resetMs: 30_000 });
    let primaryCalls = 0;
    let fallbackCalls = 0;
    let primaryHealthy = false;
    const execute = {
      "bias-llm-primary": () => {
        primaryCalls++;
        if (!primaryHealthy) throw new Error("provider 503");
        return { output: { score: 0.3, label: "centre-left" }, confidence: 0.95, inputTokens: 1000, outputTokens: 100 };
      },
      "bias-scoring-core-v1": () => {
        fallbackCalls++;
        return { output: { score: 0.35, label: "centre" }, confidence: 0.7 };
      },
    };
    const input = { headline: "Outage headline", excerpt: "Excerpt" };
    // 1st failure: primary fails, fallback serves, queue gets one replay job.
    const r1 = await runIntelligenceTask({ task: "bias_scoring", input, registry, routes, cache, queue, circuit, execute, now: NOW });
    expect(r1).toMatchObject({ served: true, source: "fallback", cacheHit: false, degraded: true, output: { score: 0.35, label: "centre" } });
    expect(r1.provenance).toMatchObject({ entryId: "bias-scoring-core-v1", model: "scores-v1", promptVersion: "rubric-v1", provider: "deterministic-core" });
    expect(r1.degradedFlags).toEqual(expect.arrayContaining(["fallback_used:bias_scoring:bias-scoring-core-v1", expect.stringMatching(/^queued_backfill:bf_/)]));
    expect(r1.attemptedEntries).toEqual([{ entryId: "bias-llm-primary", status: "error", error: "provider 503" }, { entryId: "bias-scoring-core-v1", status: "success" }]);
    expect(queue.jobs).toHaveLength(1);
    expect(queue.jobs[0]).toMatchObject({ status: "queued", task: "bias_scoring", primaryEntryId: "bias-llm-primary", fallbackEntryId: "bias-scoring-core-v1", attempts: 0 });
    expect(r1.queuedBackfillJobId).toBe(queue.jobs[0].jobId);
    // 2nd failure: threshold 2 opens circuit and no duplicate job.
    const r2 = await runIntelligenceTask({ task: "bias_scoring", input, registry, routes, cache, queue, circuit, execute, now: new Date(NOW.getTime() + 1000) });
    expect(r2.degradedFlags).toContain("circuit_opened:example-llm");
    expect(queue.jobs).toHaveLength(1);
    expect(primaryCalls).toBe(2);
    // 3rd call while open: primary skipped due circuit_open, fallback still serves, no primary call.
    const r3 = await runIntelligenceTask({ task: "bias_scoring", input, registry, routes, cache, queue, circuit, execute, now: new Date(NOW.getTime() + 2000) });
    expect(r3).toMatchObject({ served: true, source: "fallback", degraded: true });
    expect(r3.degradedFlags).toEqual(expect.arrayContaining(["circuit_open:example-llm", "fallback_used:bias_scoring:bias-scoring-core-v1"]));
    expect(r3.attemptedEntries[0]).toEqual({ entryId: "bias-llm-primary", status: "circuit_open" });
    expect(primaryCalls).toBe(2);
    expect(fallbackCalls).toBe(3);
    expect(circuit.snapshot(NOW).providers["example-llm"].open).toBe(true);

    // Provider recovers after reset; backfill executes queued job once, caches primary result.
    primaryHealthy = true;
    const recovered = await recoverBackfillQueue({ queue, cache, registry, execute, circuit, now: new Date(NOW.getTime() + 40_000) });
    expect(recovered).toMatchObject({ version: BACKFILL_QUEUE_VERSION, processedJobIds: [queue.jobs[0].jobId], failedJobIds: [], duplicateJobIds: [], executorCalls: 1 });
    expect(queue.jobs[0].status).toBe("completed");
    expect(queue.jobs[0].attempts).toBe(1);
    expect(queue.jobs[0].outputHash).toMatch(/^[a-z0-9]{16}$/);
    expect(primaryCalls).toBe(3);
    // Re-running recovery is idempotent: completed job skipped, no extra call, no duplicate.
    const again = await recoverBackfillQueue({ queue, cache, registry, execute, circuit, now: new Date(NOW.getTime() + 41_000) });
    expect(again).toMatchObject({ processedJobIds: [], duplicateJobIds: [], executorCalls: 0 });
    expect(again.skippedJobIds).toEqual([queue.jobs[0].jobId]);
    expect(primaryCalls).toBe(3);
    expect(queue.jobs).toHaveLength(1);
    // Normal run now hits recovered primary cache with primary provenance and no degradation.
    const after = await runIntelligenceTask({ task: "bias_scoring", input, registry, routes, cache, queue, circuit, execute, now: new Date(NOW.getTime() + 42_000) });
    expect(after).toMatchObject({ source: "cache", cacheHit: true, degraded: false, output: { score: 0.3, label: "centre-left" } });
    expect(after.provenance).toMatchObject({ entryId: "bias-llm-primary", model: "example-model-v2", promptVersion: "bias-prompt-v2" });
    expect(primaryCalls).toBe(3);
  });

  it("deduplicates duplicate queued jobs, handles all-provider failure and missing routes gracefully", async () => {
    const queue = createPendingIntelligenceQueue();
    const cache = createReproducibilityCache();
    const registry = buildModelRegistry([...DEFAULT_REGISTRY_ENTRIES, paidPrimary()]);
    const routes: TaskRoute[] = [{ task: "bias_scoring", primaryEntryId: "bias-llm-primary", fallbackEntryIds: ["bias-scoring-core-v1"], queueForReplayOnFallback: true }];
    let primaryAttempts = 0;
    const execute = {
      "bias-llm-primary": () => { primaryAttempts++; return { output: { ok: true } }; },
      "bias-scoring-core-v1": () => ({ output: { fallback: true } }),
    };
    // All providers fail -> served false with degraded flags.
    const failed = await runIntelligenceTask({
      task: "bias_scoring",
      input: { headline: "doomed" },
      registry,
      routes,
      cache,
      queue,
      circuit: new ProviderCircuitBreaker({ failureThreshold: 5, resetMs: 10_000 }),
      execute: { "bias-llm-primary": () => { throw new Error("down"); }, "bias-scoring-core-v1": () => { throw new Error("also down"); } },
      now: NOW,
    });
    expect(failed).toMatchObject({ served: false, source: "none", degraded: true, output: null, outputHash: null, provenance: null });
    expect(failed.degradedFlags).toContain("all_providers_failed:bias_scoring");
    expect(failed.attemptedEntries.every((a) => a.status === "error")).toBe(true);
    // Missing route -> served false route_error (ingestion must not block).
    const noRoute = await runIntelligenceTask({ task: "nope", input: {}, registry, routes, execute, now: NOW });
    expect(noRoute).toMatchObject({ served: false, degraded: true, degradedFlags: ["route_error:UNROUTED_TASK"] });
    // Manually duplicate queue entries: recovery processes one and marks duplicate.
    const job = {
      jobId: "bf_dup_test",
      idempotencyKey: "bias_scoring:abc:bias-llm-primary",
      task: "bias_scoring",
      inputHash: "abc",
      input: { headline: "dup" },
      primaryEntryId: "bias-llm-primary",
      fallbackEntryId: "bias-scoring-core-v1",
      reason: "test",
      status: "queued" as const,
      createdAt: NOW.toISOString(),
      completedAt: null,
      attempts: 0,
      outputHash: null,
    };
    queue.jobs.push({ ...job }, { ...job, jobId: "bf_dup_test2" });
    const recovered = await recoverBackfillQueue({ queue, cache, registry, execute, now: NOW });
    expect(recovered.processedJobIds).toEqual(["bf_dup_test"]);
    expect(recovered.duplicateJobIds).toEqual(["bf_dup_test2"]);
    expect(primaryAttempts).toBe(1);
    expect(queue.jobs.find((j) => j.jobId === "bf_dup_test2")?.status).toBe("duplicate");
  });
});

describe("Model registry API/MCP exposure and docs (PRJ-5711, PRJ-5716, PRJ-5717)", () => {
  it("serves registry/routes/fallback metadata over REST and MCP and documents the contracts", async () => {
    const sandbox = await createSandbox();
    const res = await sandbox.req("GET", "/api/v1/model-registry");
    expect(res.status).toBe(200);
    const etag = res.headers.get("etag");
    expect(etag).toBeTruthy();
    expect(res.json).toMatchObject({
      version: MODEL_REGISTRY_VERSION,
      policy: { paidAiEnabledV1: false, routingRequiresRegistryEntry: true, zeroCostDefaults: true },
      routingValidation: { valid: true, errors: [] },
      fallback: { version: FALLBACK_LADDER_VERSION, cacheVersion: REPRODUCIBILITY_CACHE_VERSION, queueVersion: BACKFILL_QUEUE_VERSION, circuitBreaker: { failureThreshold: 2, resetMs: 30_000 } },
    });
    expect(res.json.entries.find((e: any) => e.entryId === "bias-scoring-core-v1")).toMatchObject({ provider: "deterministic-core", promptVersion: "rubric-v1", rolloutState: "active", costRates: { inputPer1kUsd: 0, outputPer1kUsd: 0 } });
    expect(res.json.routes.find((r: any) => r.task === "bias_scoring")).toMatchObject({ primaryEntryId: "bias-scoring-core-v1", fallbackEntryIds: [] });
    expect(res.json.fallback.ladders).toHaveLength(5);
    const notModified = await sandbox.req("GET", "/api/v1/model-registry", { headers: { "If-None-Match": String(etag) } });
    expect(notModified.status).toBe(304);

    const list = await sandbox.req("POST", "/api/v1/mcp", { body: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} } });
    expect(list.status).toBe(200);
    expect(list.json.result.tools.some((t: any) => t.name === "get_model_registry")).toBe(true);
    const call = await sandbox.req("POST", "/api/v1/mcp", { body: { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "get_model_registry", arguments: {} } } });
    expect(call.status).toBe(200);
    expect(call.json.result.isError).toBe(false);
    expect(call.json.result.structuredContent).toMatchObject({ version: MODEL_REGISTRY_VERSION, routingValidation: { valid: true } });

    const doc = readFileSync(path.join(root, "docs/ops/MODEL_REGISTRY_ROUTING_CACHE.md"), "utf8");
    for (const term of ["PRJ-5711", "PRJ-5716", "PRJ-5717", "model-registry-v1", "reproducibility-cache-v1", "fallback-ladder-v1", "intelligence-backfill-queue-v1", "GET /api/v1/model-registry", "get_model_registry", "buildModelRegistry", "validateRoutingTable", "applyRoutingChange", "UNREGISTERED_ROUTE_ENTRY", "ROUTE_ENTRY_TASK_MISMATCH", "ROUTE_ENTRY_INACTIVE", "stampModelProvenance", "computeCacheKey", "invalidateCacheForEntryChange", "ProviderCircuitBreaker", "runIntelligenceTask", "recoverBackfillQueue", "degradedFlags", "queueForReplayOnFallback", "$0", "Limitations"]) expect(doc).toContain(term);
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    for (const term of ["PRJ-5711", "PRJ-5716", "PRJ-5717", "model-registry-v1", "reproducibility-cache-v1", "fallback-ladder-v1", "MODEL_REGISTRY_ROUTING_CACHE.md", "/api/v1/model-registry", "get_model_registry"]) expect(changelog).toContain(term);
  });
});
