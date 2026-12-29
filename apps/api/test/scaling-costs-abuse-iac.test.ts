import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  BACKPRESSURE_VERSION,
  resolveBackpressurePolicy,
  simulateBackpressure,
  FETCH_COST_VERSION,
  benchmarkFetchCosts,
  D1_COST_VERSION,
  estimateD1PipelineCosts,
  UNIT_ECONOMICS_VERSION,
  buildUnitEconomicsReport,
  ABUSE_CONTROLS_VERSION,
  resolveAbuseControlPolicy,
  LayeredRateLimiter,
  evaluateWafBotControl,
  simulateAbuseScenario,
  buildLimitEventsDashboard,
  CLOUDFLARE_IAC_VERSION,
  CLOUDFLARE_IAC_ADR,
  STAGING_DESIRED_RESOURCES,
  planCloudflareBootstrap,
  diffCloudflareConfig,
} from "@biaslens/shared";
import { createSandbox, SANDBOX_NOW_ISO } from "../src/sandbox";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const NOW = new Date(SANDBOX_NOW_ISO);

describe("Pipeline backpressure and provider quotas (PRJ-6085)", () => {
  it("enforces concurrency, priority lanes/backfill yielding, shedding and token-bucket quotas with health visibility", () => {
    expect(BACKPRESSURE_VERSION).toBe("pipeline-backpressure-v1");
    const defaults = resolveBackpressurePolicy({});
    expect(defaults).toMatchObject({ stages: { fetch: 4, ai: 2, db: 2 }, maxQueueDepth: 100, sourceCapacity: 10, providerCapacity: 20, priorityOrder: ["breaking", "fresh", "backfill"] });
    expect(resolveBackpressurePolicy({ BP_CONCURRENCY_FETCH: "99", BP_MAX_QUEUE_DEPTH: "0", BP_PROVIDER_REFILL: "bad" })).toMatchObject({ stages: { fetch: 64 }, maxQueueDepth: 1, providerRefillPerSecond: 0.33 });

    const policy = { ...resolveBackpressurePolicy({}), stages: { fetch: 1, ai: 1, db: 1 }, sourceCapacity: 100, providerCapacity: 100, sourceRefillPerSecond: 50, providerRefillPerSecond: 50, maxQueueDepth: 100 };
    const sim = simulateBackpressure({
      policy,
      now: NOW,
      horizonSeconds: 10,
      items: [
        { id: "b1", lane: "backfill", sourceId: "s1", provider: "p1", enqueuedAt: 0, durationMs: 1000 },
        { id: "b2", lane: "backfill", sourceId: "s1", provider: "p1", enqueuedAt: 0, durationMs: 1000 },
        { id: "f1", lane: "fresh", sourceId: "s1", provider: "p1", enqueuedAt: 1, durationMs: 1000 },
        { id: "br1", lane: "breaking", sourceId: "s1", provider: "p1", enqueuedAt: 2, durationMs: 1000 },
      ],
    });
    expect(sim.completed.map((c) => c.id)).toEqual(["b1", "f1", "br1", "b2"]);
    expect(sim.metrics).toMatchObject({ total: 4, completed: 4, shed: 0, quotaBreaches: 0, maxConcurrentByStage: { fetch: 1, ai: 0, db: 0 }, backfillYieldedToFresh: true });
    expect(sim.metrics.backfillDeferredTicks).toBeGreaterThanOrEqual(2);
    expect(sim.metrics.maxQueueAgeMs).toBeLessThanOrEqual(policy.maxQueueAgeSeconds * 1000);
    expect(sim.metrics.maxQueueAgeMs).toBeGreaterThan(0);
    expect(sim.health).toMatchObject({ version: BACKPRESSURE_VERSION, degraded: true, shedding: false });
    expect(sim.health.degradedModes).toContain("backfill_yielded_to_fresh");
    expect(sim.notes.join(" ")).toContain("priority lanes");
    const b2 = sim.completed.find((c) => c.id === "b2")!;
    expect(Date.parse(b2.startedAt)).toBeGreaterThan(Date.parse(sim.completed.find((c) => c.id === "f1")!.finishedAt) - 1);

    // Queue-depth shedding drops backfill first and keeps totals consistent.
    const shedPolicy = { ...policy, stages: { fetch: 1, ai: 1, db: 1 }, maxQueueDepth: 2, sourceCapacity: 100, providerCapacity: 100, sourceRefillPerSecond: 100, providerRefillPerSecond: 100 };
    const shedSim = simulateBackpressure({ policy: shedPolicy, now: NOW, horizonSeconds: 10, items: Array.from({ length: 5 }, (_, i) => ({ id: `bf${i}`, lane: "backfill" as const, sourceId: "s1", provider: "p1", enqueuedAt: 0, durationMs: 1000 })) });
    expect(shedSim.metrics.completed + shedSim.metrics.shed).toBe(5);
    expect(shedSim.metrics.shed).toBeGreaterThanOrEqual(2);
    expect(shedSim.shed.every((s) => s.lane === "backfill" && s.reason.includes("shed"))).toBe(true);
    expect(shedSim.health.shedding).toBe(true);
    expect(shedSim.health.degradedModes).toContain("backfill_shed");

    // Provider token bucket denies beyond capacity/refill without exceeding quota.
    const quotaPolicy = { ...policy, stages: { fetch: 4, ai: 1, db: 1 }, providerCapacity: 1, providerRefillPerSecond: 0.1, sourceCapacity: 10, sourceRefillPerSecond: 1 };
    const quotaSim = simulateBackpressure({ policy: quotaPolicy, now: NOW, horizonSeconds: 2, items: [1, 2, 3].map((i) => ({ id: `q${i}`, lane: "fresh" as const, sourceId: "s1", provider: "p1", enqueuedAt: 0, durationMs: 1000 })) });
    expect(quotaSim.metrics.completed).toBe(1);
    expect(quotaSim.metrics.quotaDeniedCount).toBeGreaterThan(0);
    expect(quotaSim.metrics.quotaBreaches).toBe(0);
    expect(quotaSim.providerRemaining["provider:p1"]).toBeLessThanOrEqual(1);
  });
});

describe("Fetch and D1 cost benchmarks (PRJ-6101, PRJ-6102)", () => {
  it("reports fetch requests/subrequests per 1k articles, 304 ratios and monthly quota forecast", () => {
    expect(FETCH_COST_VERSION).toBe("fetch-cost-v1");
    const bench = benchmarkFetchCosts({ sources: 10, cadenceMinutes: 30, unchangedRatio: 0.8, conditionalGetSupportRatio: 1, newArticlesPerSourcePerDay: 5, articlesPerFetch: 8, perArticleExternalCalls: 0, now: NOW });
    expect(bench).toMatchObject({ version: FETCH_COST_VERSION, generatedAt: NOW.toISOString() });
    expect(bench.results).toMatchObject({ pollsPerSourcePerDay: 48, totalPollsPerDay: 480, conditional304Polls: 384, fullPayloadPolls: 96, unchanged304Ratio: 0.8, newArticlesPerDay: 50, workersRequestsPerDay: 480, subrequestsPerDay: 480, requestsPer1kArticles: 9600, subrequestsPer1kArticles: 9600, requestsPerNewArticle: 9.6, monthlyWorkersRequests: 14400, payloadPollsAvoidedPct: 0.8 });
    expect(bench.results.monthlyWorkersQuotaPct).toBeGreaterThan(0);
    const withCalls = benchmarkFetchCosts({ sources: 10, cadenceMinutes: 30, unchangedRatio: 0.8, conditionalGetSupportRatio: 1, newArticlesPerSourcePerDay: 5, perArticleExternalCalls: 1, now: NOW });
    expect(withCalls.results.subrequestsPerDay).toBe(530);
    expect(withCalls.results.subrequestsPer1kArticles).toBe(10600);
    const noCond = benchmarkFetchCosts({ sources: 2, cadenceMinutes: 60, unchangedRatio: 0.9, conditionalGetSupportRatio: 0, newArticlesPerSourcePerDay: 1, now: NOW });
    expect(noCond.results.conditional304Polls).toBe(0);
    expect(noCond.results.unchanged304Ratio).toBe(0);
    expect(noCond.notes.join(" ")).toContain("Conditional GET/ETag 304s");
  });

  it("reports D1 rows read/written per stage, hot query budgets, storage forecast and raw-payload violations", () => {
    expect(D1_COST_VERSION).toBe("d1-cost-v1");
    const report = estimateD1PipelineCosts({
      articlesPerDay: 1000,
      rawPayloadBytesInD1: 0,
      auditRowsPerDay: 500,
      forecastMonths: 12,
      now: NOW,
      queries: [
        { name: "ingest_upsert", stage: "ingest", callsPerDay: 10, rowsReadPerCall: 500, rowsWrittenPerCall: 200 },
        { name: "rank_hot", stage: "rank", callsPerDay: 1000, rowsReadPerCall: 100, rowsWrittenPerCall: 0, budgetRowsReadPerDay: 150000, hot: true },
        { name: "chatty_admin", stage: "admin", callsPerDay: 100, rowsReadPerCall: 2000, rowsWrittenPerCall: 5, budgetRowsReadPerDay: 100000 },
        { name: "claim_lookup", stage: "claim", callsPerDay: 500, rowsReadPerCall: 50, rowsWrittenPerCall: 2, budgetRowsReadPerDay: 50000 },
      ],
    });
    expect(report).toMatchObject({ version: D1_COST_VERSION, generatedAt: NOW.toISOString() });
    expect(report.byStage).toEqual(expect.arrayContaining([expect.objectContaining({ stage: "ingest", rowsReadPerDay: 5000, rowsWrittenPerDay: 2000 }), expect.objectContaining({ stage: "rank", rowsReadPerDay: 100000 }), expect.objectContaining({ stage: "admin", rowsReadPerDay: 200000, rowsWrittenPerDay: 500 })]));
    expect(report.queries.find((q) => q.name === "rank_hot")).toMatchObject({ withinBudget: true, hot: true, rowsReadPerDay: 100000 });
    expect(report.queries.find((q) => q.name === "chatty_admin")?.withinBudget).toBe(false);
    expect(report.budgetViolations).toEqual(["chatty_admin"]);
    expect(report.totals.rowsReadPerDay).toBe(330000);
    expect(report.totals.rowsWrittenPerDay).toBe(5000);
    expect(report.totals.storageGrowthBytesPerMonth).toBeGreaterThan(0);
    expect(report.totals.rawPayloadInD1Violation).toBe(false);
    expect(report.forecast).toHaveLength(12);
    expect(report.forecast[11].storageBytes).toBeGreaterThan(report.forecast[0].storageBytes);
    expect(report.notes.join(" ")).toContain("Raw payloads stay in R2");
    const badRaw = estimateD1PipelineCosts({ articlesPerDay: 10, rawPayloadBytesInD1: 1024, queries: [] });
    expect(badRaw.totals.rawPayloadInD1Violation).toBe(true);
    expect(badRaw.budgetViolations).toContain("raw_payload_in_d1");
  });

  it("builds unit economics dashboard and scale trigger table with monthly review", () => {
    expect(UNIT_ECONOMICS_VERSION).toBe("unit-economics-v1");
    const low = buildUnitEconomicsReport({
      now: NOW,
      env: { USAGE_WORKERS_REQUESTS_DAILY_LIMIT: "100000", USAGE_D1_ROWS_READ_DAILY_LIMIT: "5000000", USAGE_D1_ROWS_WRITTEN_DAILY_LIMIT: "100000", USAGE_D1_STORAGE_BYTES_LIMIT: "5368709120" },
      usage: { fetchedArticles: 1000, scoredArticles: 1000, dailyUsers: 100, searches: 500, mcpCalls: 500, workersRequests: 10000, d1RowsRead: 1_000_000, d1RowsWritten: 10_000, storageBytes: 100_000_000, paidSpendUsd: 0 },
    });
    expect(low).toMatchObject({ version: UNIT_ECONOMICS_VERSION, generatedAt: NOW.toISOString(), forecastReview: { cadence: "monthly", reviewedAt: NOW.toISOString(), nextReviewDue: new Date(NOW.getTime() + 30 * 86_400_000).toISOString() } });
    expect(low.unitMetrics.find((m) => m.metric === "cost_per_1k_fetched_articles_usd")?.value).toBe(0);
    expect(low.unitMetrics.find((m) => m.metric === "requests_per_1k_scored_articles")?.value).toBe(10000);
    expect(low.unitMetrics.find((m) => m.metric === "d1_rows_read_per_daily_user")?.value).toBe(10000);
    expect(low.unitMetrics.find((m) => m.metric === "d1_rows_read_per_1k_searches")?.value).toBe(2_000_000);
    expect(low.unitMetrics.find((m) => m.metric === "requests_per_1k_mcp_calls")?.value).toBe(20000);
    expect(low.unitMetrics.find((m) => m.metric === "mcp_calls_per_daily_user")?.value).toBe(5);
    expect(low.quotas.every((q) => q.status === "ok")).toBe(true);
    expect(low.triggers.every((t) => t.owner.includes("Humza") && t.action.length > 5 && t.exitTrigger.length > 5)).toBe(true);

    const high = buildUnitEconomicsReport({
      now: NOW,
      env: { USAGE_WORKERS_REQUESTS_DAILY_LIMIT: "1000", USAGE_D1_ROWS_READ_DAILY_LIMIT: "1000", USAGE_D1_ROWS_WRITTEN_DAILY_LIMIT: "1000", USAGE_D1_STORAGE_BYTES_LIMIT: "1000" },
      usage: { fetchedArticles: 1000, scoredArticles: 1000, dailyUsers: 100, searches: 100, mcpCalls: 100, workersRequests: 850, d1RowsRead: 950, d1RowsWritten: 800, storageBytes: 500, paidSpendUsd: 0.01 },
    });
    expect(high.quotas.find((q) => q.resource === "workers_requests_daily")).toMatchObject({ pct: 0.85, status: "optimise" });
    expect(high.quotas.find((q) => q.resource === "d1_rows_read_daily")).toMatchObject({ pct: 0.95, status: "upgrade_or_exit" });
    expect(high.quotas.find((q) => q.resource === "paid_ai_spend")).toMatchObject({ status: "upgrade_or_exit" });
    expect(high.triggers.find((t) => t.resource === "d1_rows_read_daily")).toMatchObject({ status: "upgrade_or_exit", thresholdPct: 0.9 });
    expect(high.triggers.find((t) => t.resource === "workers_requests_daily")).toMatchObject({ status: "optimise", thresholdPct: 0.7 });
  });
});

describe("Layered rate limiting, WAF/bot controls and quotas (PRJ-6112)", () => {
  it("enforces route-specific layered limits, separate MCP quota, structured 429 and abuse dashboards", () => {
    expect(ABUSE_CONTROLS_VERSION).toBe("abuse-controls-v1");
    const policy = resolveAbuseControlPolicy({});
    expect(policy.rules.map((r) => r.id)).toEqual(["web_read", "search", "mcp", "meme_handoff", "claims", "feedback"]);
    expect(policy.rules.find((r) => r.id === "mcp")).toMatchObject({ namespace: "mcp", limitPerMinute: 60 });
    expect(policy.structured429).toMatchObject({ status: 429, code: "RATE_LIMITED" });
    expect(policy.structured429.headers).toEqual(expect.arrayContaining(["Retry-After", "X-RateLimit-Remaining"]));
    expect(resolveAbuseControlPolicy({ RATE_LIMIT_SEARCH_PER_MIN: "5" }).rules.find((r) => r.id === "search")?.limitPerMinute).toBe(5);

    const limiter = new LayeredRateLimiter({});
    for (let i = 0; i < 120; i++) {
      const d = limiter.evaluate({ path: "/api/v1/feed", ip: "1.1.1.1", keyId: "k1", now: new Date(NOW.getTime() + i) });
      expect(d.allowed, `req ${i}`).toBe(true);
    }
    const limited = limiter.evaluate({ path: "/api/v1/feed", ip: "1.1.1.1", keyId: "k1", now: new Date(NOW.getTime() + 121) });
    expect(limited).toMatchObject({ allowed: false, status: 429, ruleId: "web_read", namespace: "web", limitPerMinute: 120, remaining: 0 });
    expect(limited.layer).toBe("ip");
    expect(limited.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(limited.headers["Retry-After"]).toBe(String(limited.retryAfterSeconds));
    expect(limited.problem).toMatchObject({ status: 429, code: "RATE_LIMITED", retryAfterSeconds: limited.retryAfterSeconds, ruleId: "web_read" });
    // Separate key/ip unaffected.
    expect(limiter.evaluate({ path: "/api/v1/feed", ip: "1.1.1.2", keyId: "k2", now: new Date(NOW.getTime() + 121) }).allowed).toBe(true);

    const searchLimiter = new LayeredRateLimiter({});
    const searchAllowed = Array.from({ length: 30 }, (_, i) => searchLimiter.evaluate({ path: "/api/v1/search", ip: "2.2.2.2", keyId: "ks", now: new Date(NOW.getTime() + i) }).allowed).filter(Boolean).length;
    expect(searchAllowed).toBe(30);
    expect(searchLimiter.evaluate({ path: "/api/v1/search", ip: "2.2.2.2", keyId: "ks", now: new Date(NOW.getTime() + 31) }).status).toBe(429);
    const handoffLimiter = new LayeredRateLimiter({});
    for (let i = 0; i < 10; i++) expect(handoffLimiter.evaluate({ path: "/api/v1/handoff", ip: "3.3.3.3", keyId: "kh", now: new Date(NOW.getTime() + i) }).allowed).toBe(true);
    expect(handoffLimiter.evaluate({ path: "/api/v1/handoff", ip: "3.3.3.3", keyId: "kh", now: new Date(NOW.getTime() + 11) }).status).toBe(429);

    // MCP quota is separate from web quota for same key/ip.
    const mcpLimiter = new LayeredRateLimiter({});
    let mcpAllowed = 0;
    for (let i = 0; i < 65; i++) if (mcpLimiter.evaluate({ path: "/api/v1/mcp", ip: "4.4.4.4", keyId: "same-key", now: new Date(NOW.getTime() + i) }).allowed) mcpAllowed++;
    expect(mcpAllowed).toBe(60);
    expect(mcpLimiter.evaluate({ path: "/api/v1/mcp", ip: "4.4.4.4", keyId: "same-key", now: new Date(NOW.getTime() + 66) }).status).toBe(429);
    expect(mcpLimiter.evaluate({ path: "/api/v1/feed", ip: "4.4.4.4", keyId: "same-key", now: new Date(NOW.getTime() + 66) }).allowed).toBe(true);

    const scenario = simulateAbuseScenario({ now: NOW, normalRequests: 50, abuseRequests: 40, abusePath: "/api/v1/search" });
    expect(scenario).toMatchObject({ version: ABUSE_CONTROLS_VERSION, normal: { allowed: 50, blocked: 0 }, abuse: { allowed: 30, blocked429: 10, layer: "ip" }, mcpSeparateFromWeb: true });
    expect(scenario.abuse.firstRetryAfter).toBeGreaterThanOrEqual(1);
    expect(scenario.dashboard).toMatchObject({ total: 90, allowed: 80, limited429: 10, retryAfterSeen: true });
    expect(scenario.dashboard.byRoute["/api/v1/search"]).toEqual({ allowed: 30, limited429: 10 });
    expect(scenario.dashboard.byRoute["/api/v1/feed"]).toEqual({ allowed: 50, limited429: 0 });
    expect(scenario.dashboard.byLayer.ip).toBe(10);
    expect(scenario.dashboard.byNamespace.web.limited429).toBe(10);

    expect(evaluateWafBotControl({ ip: "5.5.5.5", userAgent: "Mozilla/5.0" })).toMatchObject({ action: "allow", matchedRule: "allow" });
    expect(evaluateWafBotControl({ ip: "5.5.5.5", userAgent: "BiasLensBot/1.0 (+https://biaslens.humza.website/bot)" }).action).toBe("allow");
    expect(evaluateWafBotControl({ ip: "5.5.5.5", userAgent: "EvilScraperBot/1.0" })).toMatchObject({ action: "challenge", reason: "bot_user_agent_challenge" });
    expect(evaluateWafBotControl({ ip: "5.5.5.5", userAgent: "Mozilla/5.0", suspiciousScore: 0.72 })).toMatchObject({ action: "challenge", turnstileRequired: true });
    expect(evaluateWafBotControl({ ip: "5.5.5.5", userAgent: "Mozilla/5.0", repeatedHumanAbuse: true })).toMatchObject({ action: "challenge", turnstileRequired: true, reason: "repeated_human_abuse" });
    expect(evaluateWafBotControl({ ip: "5.5.5.5", userAgent: "Mozilla/5.0", suspiciousScore: 0.95 })).toMatchObject({ action: "block", reason: "high_suspicion_score" });
    expect(evaluateWafBotControl({ ip: "5.5.5.5", userAgent: "Mozilla/5.0", path: "/api/v1/admin/keys", suspiciousScore: 0.85 })).toMatchObject({ action: "block", reason: "admin_path_high_suspicion" });
  });
});

describe("Cloudflare resources as code ADR and bootstrap (PRJ-6129)", () => {
  it("records ADR decision A, plans idempotent staging bootstrap with no secrets and detects orphans/config diffs", () => {
    expect(CLOUDFLARE_IAC_VERSION).toBe("cloudflare-iac-v1");
    expect(CLOUDFLARE_IAC_ADR).toMatchObject({ decision: "A_wrangler_config_and_scripts", options: expect.arrayContaining([expect.objectContaining({ id: "A", selected: true }), expect.objectContaining({ id: "B", selected: false })]) });
    expect(CLOUDFLARE_IAC_ADR.secretsPolicy).toContain("Never store secrets");
    expect(STAGING_DESIRED_RESOURCES).toHaveLength(5);
    const first = planCloudflareBootstrap({ desired: STAGING_DESIRED_RESOURCES, existing: [], now: NOW });
    expect(first).toMatchObject({ version: CLOUDFLARE_IAC_VERSION, generatedAt: NOW.toISOString(), env: "staging", dryRun: true, decision: "A_wrangler_config_and_scripts", creates: 5, noops: 0, orphans: [], inventoryMatchesAccount: false, secretsWritten: false, configDiffReviewedInPr: true });
    expect(first.actions.every((a) => a.action === "create" && a.command.includes("wrangler") && a.command.includes("--env staging"))).toBe(true);
    expect(first.actions.map((a) => a.type)).toEqual(["d1", "kv", "queue", "r2", "worker"]);
    expect(first.actions.find((a) => a.type === "d1")?.command).toContain("wrangler d1 create biaslens-db-staging");
    expect(first.notes.join(" ")).toContain("No secrets are written");

    const existing = STAGING_DESIRED_RESOURCES.map((r) => ({ env: r.env, type: r.type, name: r.name }));
    const second = planCloudflareBootstrap({ desired: STAGING_DESIRED_RESOURCES, existing, now: NOW });
    expect(second).toMatchObject({ creates: 0, noops: 5, orphans: [], inventoryMatchesAccount: true });
    expect(second.actions.every((a) => a.action === "noop")).toBe(true);
    const withOrphan = planCloudflareBootstrap({ desired: STAGING_DESIRED_RESOURCES, existing: [...existing, { env: "staging", type: "kv", name: "old-unused" }], now: NOW });
    expect(withOrphan.orphans).toEqual([{ env: "staging", type: "kv", name: "old-unused" }]);
    expect(withOrphan.inventoryMatchesAccount).toBe(false);
    expect(withOrphan.notes.join(" ")).toContain("never destroyed automatically");

    const added = [...STAGING_DESIRED_RESOURCES, { env: "staging" as const, type: "kv" as const, name: "biaslens-flags-staging" }];
    const diff = diffCloudflareConfig(STAGING_DESIRED_RESOURCES, added);
    expect(diff).toMatchObject({ unchanged: STAGING_DESIRED_RESOURCES, removed: [], changed: true });
    expect(diff.added).toHaveLength(1);
    expect(diffCloudflareConfig(added, STAGING_DESIRED_RESOURCES).removed).toHaveLength(1);

    const cli = spawnSync(process.execPath, [path.join(root, "node_modules/tsx/dist/cli.mjs"), path.join(root, "scripts/cf-bootstrap.ts"), "--env", "staging", "--json"], { cwd: root, encoding: "utf8", timeout: 60_000 });
    expect(cli.status, cli.stderr).toBe(0);
    const parsed = JSON.parse(cli.stdout);
    expect(parsed).toMatchObject({ env: "staging", creates: 5, noops: 0, secretsWritten: false });

    const doc = readFileSync(path.join(root, "docs/ops/SCALING_COSTS_BACKPRESSURE.md"), "utf8");
    for (const term of ["PRJ-6085", "PRJ-6101", "PRJ-6102", "PRJ-6105", "PRJ-6112", "pipeline-backpressure-v1", "fetch-cost-v1", "d1-cost-v1", "unit-economics-v1", "abuse-controls-v1", "resolveBackpressurePolicy", "simulateBackpressure", "ProviderTokenBucket", "benchmarkFetchCosts", "estimateD1PipelineCosts", "buildUnitEconomicsReport", "resolveAbuseControlPolicy", "LayeredRateLimiter", "evaluateWafBotControl", "simulateAbuseScenario", "buildLimitEventsDashboard", "Limitations"]) expect(doc).toContain(term);
    const adr = readFileSync(path.join(root, "docs/architecture/CLOUDFLARE_IAC_ADR.md"), "utf8");
    for (const term of ["PRJ-6129", "cloudflare-iac-v1", "CLOUDFLARE_IAC_ADR", "planCloudflareBootstrap", "diffCloudflareConfig", "scripts/cf-bootstrap.ts", "cf:bootstrap", "STAGING_DESIRED_RESOURCES", "secretsWritten:false", "Limitations"]) expect(adr).toContain(term);
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    for (const term of ["PRJ-6085", "PRJ-6101", "PRJ-6102", "PRJ-6105", "PRJ-6112", "PRJ-6129", "pipeline-backpressure-v1", "fetch-cost-v1", "d1-cost-v1", "unit-economics-v1", "abuse-controls-v1", "cloudflare-iac-v1", "SCALING_COSTS_BACKPRESSURE.md", "CLOUDFLARE_IAC_ADR.md"]) expect(changelog).toContain(term);
  });

  it("exposes scaling policy over API", async () => {
    const sandbox = await createSandbox({ now: () => NOW });
    const res = await sandbox.req("GET", "/api/v1/scaling/policy");
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      version: "scaling-ops-policy-v1",
      backpressure: { version: BACKPRESSURE_VERSION, stages: { fetch: 4, ai: 2, db: 2 }, priorityOrder: ["breaking", "fresh", "backfill"] },
      abuseControls: { version: ABUSE_CONTROLS_VERSION },
      unitEconomics: { version: UNIT_ECONOMICS_VERSION, reviewCadence: "monthly", triggerThresholds: { optimise: 0.7, upgradeOrExit: 0.9 } },
      costModels: { fetch: FETCH_COST_VERSION, d1: D1_COST_VERSION },
      iac: { version: CLOUDFLARE_IAC_VERSION, decision: "A_wrangler_config_and_scripts" },
      endpoint: "GET /api/v1/scaling/policy",
    });
  });
});
