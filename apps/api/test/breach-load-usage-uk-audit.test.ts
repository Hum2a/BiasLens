import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  SOURCE_REGISTRY_SEED,
  BREACH_RUNBOOK_VERSION,
  BREACH_DECISION_TARGET_HOURS,
  BREACH_TEMPLATES,
  assessBreach,
  renderBreachTemplate,
  runBreachTabletop,
  type BreachSignals,
  DEGRADATION_VERSION,
  resolveDegradationPolicy,
  assessDegradation,
  USAGE_HEADROOM_VERSION,
  resolveUsagePolicy,
  computeUsageHeadroom,
  detectUsageAnomalies,
  type UsageSnapshot,
  type Feed,
  type FeedItem,
  type Publisher,
} from "@biaslens/shared";
import { auditUkRelevanceSkew, computeUkRelevance, detectUkSlang, runPipeline } from "@biaslens/core";
import { parseFeedXml } from "@biaslens/ingestion";
import { createApp } from "../src/app";
import { MemoryStore } from "../src/store";
import { makeApiKeyRecord } from "../src/auth";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const fixture = (p: string) => readFileSync(path.join(root, "fixtures", p), "utf8");
const fixtureJson = (p: string) => JSON.parse(fixture(p));
const NOW = new Date("2026-12-29T12:30:00Z");
const bbcFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;
const guardianFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "guardian-world-rss")!;
const bbcPub = SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === "bbc-news")!;
const guardianPub = SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === "the-guardian")!;

function fixturePipeline() {
  const raw: { item: FeedItem; feed: Feed; publisher: Publisher }[] = [];
  for (const it of parseFeedXml(fixture("rss/bbc-world.xml"), bbcFeed.url)) raw.push({ item: it, feed: bbcFeed, publisher: bbcPub });
  for (const it of parseFeedXml(fixture("rss/guardian-atom.xml"), guardianFeed.url)) raw.push({ item: it, feed: guardianFeed, publisher: guardianPub });
  return runPipeline(raw, { now: NOW, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds });
}

async function setup(opts: { env?: Record<string, string>; store?: MemoryStore; now?: () => Date } = {}) {
  const pipeline = fixturePipeline();
  const store = opts.store ?? new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [] });
  const admin = await makeApiKeyRecord({ agent: "opencode", scopes: ["admin", "stories:read"], key: "bl_live_adm4_ops_secret_01" });
  const agent = await makeApiKeyRecord({ agent: "meme-agent", scopes: ["stories:read", "stories:claim", "feedback:write", "handoff:write"], key: "bl_live_mem4_ops_secret_02" });
  const reader = await makeApiKeyRecord({ agent: "reader", scopes: ["stories:read"], key: "bl_live_rdr4_ops_secret_03" });
  for (const r of [admin, agent, reader]) await store.saveApiKey(r.record);
  const app = createApp({ store, env: { RATE_LIMIT_DISABLED: "1", ...(opts.env ?? {}) }, now: opts.now ?? (() => NOW), apiKeys: [admin.record, agent.record, reader.record] });
  const req = async (method: string, p: string, o: { key?: string; body?: unknown; headers?: Record<string, string> } = {}) => {
    const headers: Record<string, string> = { ...(o.headers ?? {}) };
    if (o.key) headers.Authorization = `Bearer ${o.key}`;
    let body: string | undefined;
    if (o.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(o.body);
    }
    const res = await app.request(p, { method, headers, body });
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, json, text, headers: res.headers };
  };
  return { store, pipeline, req, keys: { admin: admin.plaintext!, agent: agent.plaintext!, reader: reader.plaintext! } };
}

describe("Breach detection, severity triage, notification templates & tabletop drill (PRJ-6177)", () => {
  it("triages severity/ICO/user notification decisions, enforces 72h/4h clocks, renders templates and passes the drill", () => {
    const detectedAt = "2026-12-28T09:00:00.000Z";
    const sev1 = assessBreach({ detectedAt, personalDataAffected: true, credentialsExposed: true, politicalReadingData: true, encryptedAtRest: false, affectedRecords: 50, activelyExploited: false });
    expect(sev1.version).toBe(BREACH_RUNBOOK_VERSION);
    expect(sev1.severity).toBe("sev1");
    expect(sev1.icoNotifiable).toBe(true);
    expect(sev1.userNotificationRequired).toBe(true);
    expect(sev1.decisionDueAt).toBe("2026-12-28T13:00:00.000Z"); // +4h
    expect(sev1.icoDueAt).toBe("2026-12-31T09:00:00.000Z"); // +72h
    expect(sev1.approvalChain).toEqual(["security_lead", "legal", "comms_lead"]);
    expect(sev1.forensicPreservation.join(" ")).toContain("audit_events");
    expect(sev1.decisions.find((d) => d.decision === "ico_notification")?.value).toBe("notify_within_72h");
    expect(sev1.decisions.find((d) => d.decision === "user_notification")?.value).toBe("notify_affected_users");
    // sev2: likely risk (personal data, unencrypted) but not high-risk -> ICO yes, users not required at triage.
    const sev2 = assessBreach({ detectedAt, personalDataAffected: true, credentialsExposed: false, politicalReadingData: false, encryptedAtRest: true, integrityCompromised: true, affectedRecords: 5, activelyExploited: false });
    expect(sev2.severity).toBe("sev2");
    expect(sev2.icoNotifiable).toBe(true);
    expect(sev2.userNotificationRequired).toBe(false);
    // sev1 via volume.
    const big = assessBreach({ detectedAt, personalDataAffected: true, credentialsExposed: false, politicalReadingData: false, encryptedAtRest: true, affectedRecords: 1500, activelyExploited: false });
    expect(big.severity).toBe("sev1");
    // sev3: encrypted, no confirmed risk to individuals -> document only.
    const sev3 = assessBreach({ detectedAt, personalDataAffected: false, credentialsExposed: false, politicalReadingData: false, encryptedAtRest: true, affectedRecords: 0, activelyExploited: false });
    expect(sev3.severity).toBe("sev3");
    expect(sev3.icoNotifiable).toBe(false);
    expect(sev3.userNotificationRequired).toBe(false);
    expect(sev3.decisions.find((d) => d.decision === "ico_notification")?.value).toBe("assess_and_document");
    // Encrypted political reading data is still high risk (meta-data/political interests).
    const political = assessBreach({ detectedAt, personalDataAffected: true, credentialsExposed: false, politicalReadingData: true, encryptedAtRest: true, affectedRecords: 10, activelyExploited: false });
    expect(political.severity).toBe("sev1");
    expect(political.userNotificationRequired).toBe(true);
    // Templates: all four kinds render with no leftover placeholders.
    const kinds = Object.keys(BREACH_TEMPLATES) as (keyof typeof BREACH_TEMPLATES)[];
    expect(kinds.sort()).toEqual(["ico_notification", "internal_brief", "status_page_update", "user_notification"]);
    const vars = { detectedAt, summary: "Leaked key exposed backup", dataCategories: "political reading preferences", affectedIndividuals: 120, consequences: "privacy harm", measures: "credentials rotated", securityLead: "sec", legal: "legal", commsLead: "comms", requestId: "req_breach_1", severity: "sev1", decisionDueAt: sev1.decisionDueAt, icoDecision: "notify", userDecision: "notify", userActions: "watch for phishing" };
    for (const k of kinds) {
      const txt = renderBreachTemplate(k, vars);
      expect(txt.length).toBeGreaterThan(30);
      expect(txt).not.toMatch(/\{[a-z]+\}/i);
      expect(txt).toContain("Leaked key exposed backup");
      if (k !== "status_page_update") expect(txt).toContain(detectedAt);
    }
    // Tabletop drill: decision within 4 hours, ICO filed within 72h, full template pack.
    const drill = runBreachTabletop();
    expect(drill.version).toBe(BREACH_RUNBOOK_VERSION);
    expect(drill.decisionMinutes).toBeLessThanOrEqual(BREACH_DECISION_TARGET_HOURS * 60);
    expect(drill.withinDecisionTarget).toBe(true);
    expect(drill.passed).toBe(true);
    expect(drill.icoNotifiable).toBe(true);
    expect(drill.userNotificationRequired).toBe(true);
    expect(drill.templatePack).toEqual(["ico_notification", "user_notification", "internal_brief", "status_page_update"]);
    expect(drill.icoDraft).toContain(detectedAt);
    expect(drill.icoDraft).not.toMatch(/\{[a-z]+\}/i);
    expect(drill.userNoticeDraft).toContain(detectedAt);
    expect(drill.steps.find((s) => s.action === "notification_decisions")?.minute).toBeLessThanOrEqual(240);
    expect(drill.steps.some((s) => s.action === "ico_notification_filed" && s.minute <= 72 * 60)).toBe(true);

    // CLI + committed report + runbook docs.
    const cli = spawnSync(process.execPath, [path.join(root, "node_modules/tsx/dist/cli.mjs"), path.join(root, "scripts/breach-drill.ts"), "--json"], { cwd: root, encoding: "utf8", timeout: 60_000 });
    expect(cli.status, cli.stderr).toBe(0);
    const parsed = JSON.parse(cli.stdout);
    expect(parsed.passed).toBe(true);
    expect(parsed.decisionMinutes).toBe(45);
    expect(parsed.decisionTargetHours).toBe(4);
    expect(parsed.templates).toHaveLength(4);
    const report = readFileSync(path.join(root, "docs/ops/BREACH_DRILL_REPORT.md"), "utf8");
    for (const term of ["PRJ-6177", "PASS", "45 minutes", "72-hour", "ICO notification draft", "User notification draft"]) expect(report, term).toContain(term);
    const runbook = readFileSync(path.join(root, "docs/ops/RUNBOOK_BREACH.md"), "utf8");
    for (const term of ["PRJ-6177", "72 hours", "4 hours", "assessBreach", "forensic", "BREACH_TEMPLATES", "breach:drill"]) expect(runbook, term).toContain(term);
  });
});

describe("Load test, overload policy and stale-data banner drill (PRJ-6153)", () => {
  it("assesses degradation modes/banners/actions, shows feed stale banner and passes the 5x/30-min load drill", async () => {
    const policy = resolveDegradationPolicy();
    expect(policy.p95WarnMs).toBe(500);
    const normal = assessDegradation({ p95RankingMs: 120, queueDepth: 0, staleMinutes: 5, errorRate: 0 }, policy);
    expect(normal).toMatchObject({ version: DEGRADATION_VERSION, mode: "normal", banners: [] });
    expect(normal.actions).toMatchObject({ feedLimit: 60, disableNonEssential: false, preferCachedFeed: false, shedLoad: false });
    const degraded = assessDegradation({ p95RankingMs: 600, queueDepth: 20, staleMinutes: 35, errorRate: 0 }, policy);
    expect(degraded.mode).toBe("degraded");
    expect(degraded.banners.map((b) => b.type)).toEqual(expect.arrayContaining(["stale_data", "overload"]));
    expect(degraded.banners.find((b) => b.type === "stale_data")?.severity).toBe("warning");
    expect(degraded.actions).toMatchObject({ feedLimit: 40, disableNonEssential: false, preferCachedFeed: true, shedLoad: false });
    const overload = assessDegradation({ p95RankingMs: 1100, queueDepth: 300, staleMinutes: 75, errorRate: 0.08 }, policy);
    expect(overload.mode).toBe("overload");
    expect(overload.banners.find((b) => b.type === "stale_data")?.severity).toBe("critical");
    expect(overload.banners.find((b) => b.type === "overload")?.severity).toBe("critical");
    expect(overload.banners.find((b) => b.type === "overload")?.message).toContain("cached feed");
    expect(overload.actions).toMatchObject({ feedLimit: 20, disableNonEssential: true, preferCachedFeed: true, shedLoad: true });
    expect(overload.reasons.length).toBeGreaterThanOrEqual(4);

    // Old data alone is not high demand, and the limit follows the health check.
    const aged = assessDegradation({ p95RankingMs: 0, queueDepth: 0, staleMinutes: 900, errorRate: 0 }, resolveDegradationPolicy({ FRESHNESS_STALE_MINUTES: "780" }));
    expect(aged).toMatchObject({ mode: "degraded", actions: { feedLimit: 60, preferCachedFeed: false, shedLoad: false } });
    expect(aged.banners).toEqual([{ type: "stale_data", severity: "warning", message: "These headlines were last updated 15 hours ago. Newer ones will appear after the next update." }]);
    expect(assessDegradation({ p95RankingMs: 0, queueDepth: 0, staleMinutes: 600, errorRate: 0 }, resolveDegradationPolicy({ FRESHNESS_STALE_MINUTES: "780" })).mode).toBe("normal");

    // Feed API: fresh fixture store has no degradation block; aged store (2h stale) triggers stale_data banner.
    const fresh = await setup();
    const freshFeed = await fresh.req("GET", "/api/v1/feed?preset=balanced");
    expect(freshFeed.status).toBe(200);
    expect(freshFeed.json.degradation).toBeUndefined();
    const pipeline = fixturePipeline();
    const old = new Date(NOW.getTime() - 2 * 3600_000).toISOString();
    const agedStories = pipeline.stories.map((s) => ({ ...s, fetchedAt: old, lastSeenAt: old }));
    const staleStore = new MemoryStore({ stories: agedStories, clusters: pipeline.clusters, apiKeys: [] });
    const stale = await setup({ store: staleStore });
    const staleFeed = await stale.req("GET", "/api/v1/feed?preset=balanced");
    expect(staleFeed.status).toBe(200);
    expect(staleFeed.json.degradation.mode).toBe("degraded");
    expect(staleFeed.json.degradation.banners.some((b: any) => b.type === "stale_data" && b.severity === "critical")).toBe(true);
    expect(staleFeed.json.degradation.banners.some((b: any) => b.type === "overload")).toBe(false);
    expect(staleFeed.json.degradation.actions.shedLoad).toBe(false);

    // Load test CLI (report generated at default 400 items; test CLI uses 200 items for speed, still 5x/30-min).
    const cli = spawnSync(process.execPath, [path.join(root, "node_modules/tsx/dist/cli.mjs"), path.join(root, "scripts/load-test.ts"), "--items", "200", "--cycles", "6", "--json"], { cwd: root, encoding: "utf8", timeout: 60_000 });
    expect(cli.status, cli.stderr).toBe(0);
    const parsed = JSON.parse(cli.stdout);
    expect(parsed.passed).toBe(true);
    expect(parsed.itemsPerCycle).toBe(200);
    expect(parsed.loadMultiplier).toBe(5);
    expect(parsed.baselineItemsPerCycle).toBe(40);
    expect(parsed.simulatedDurationMinutes).toBe(30);
    expect(parsed.p95RankingMs).toBeLessThan(500);
    expect(parsed.checks).toMatchObject({ sustained5xFor30Min: true, p95Under500ms: true, staleDataBannerTriggered: true, allItemsIngested: true });
    expect(parsed.staleDrill.banners.some((b: any) => b.type === "stale_data")).toBe(true);
    const report = readFileSync(path.join(root, "docs/ops/LOAD_TEST_REPORT.md"), "utf8");
    for (const term of ["PRJ-6153", "PASS", "5x baseline", "stale_data", "p95"]) expect(report, term).toContain(term);
    const doc = readFileSync(path.join(root, "docs/ops/LOAD_AND_DEGRADATION.md"), "utf8");
    for (const term of ["PRJ-6153", "5x expected peak", "500 ms", "stale-data banner", "assessDegradation", "load:test"]) expect(doc, term).toContain(term);
  }, 30000);
});

describe("Free-tier usage meter, headroom dashboard, unit costs and anomaly alerts (PRJ-6103)", () => {
  it("computes headroom/alerts/unit costs/anomalies purely and exposes the admin dashboard", async () => {
    const policy = resolveUsagePolicy();
    expect(policy.workersRequestsDaily).toBe(100_000);
    expect(policy.r2StorageBytes).toBe(10 * 1024 ** 3);
    const snapshot: UsageSnapshot = {
      day: "2026-12-29",
      generatedAt: NOW.toISOString(),
      workersRequests: 96_000, // 96% -> critical
      d1RowsRead: 4_100_000, // 82% -> warning
      d1RowsWritten: 10_000,
      d1StorageBytes: 100_000_000,
      r2StorageBytes: Math.round(8.6 * 1024 ** 3), // 86% -> warning
      queueOpsMonth: 0,
      vectorQueriesMonth: 0,
      units: { stories: 1000, claims: 500, handoffs: 100, mcpCalls: 50 },
      paidSpendUsd: 2.5,
    };
    const report = computeUsageHeadroom(snapshot, policy);
    expect(report.version).toBe(USAGE_HEADROOM_VERSION);
    expect(report.services.map((s) => s.service)).toEqual(["workers", "d1", "d1", "d1_storage", "r2", "queues", "vectorize"]);
    const workers = report.services.find((s) => s.service === "workers")!;
    expect(workers).toMatchObject({ used: 96_000, limit: 100_000, ratio: 0.96, status: "critical" });
    expect(workers.headroom).toBe(4_000);
    expect(report.services.find((s) => s.service === "d1" && s.metric === "rows read/day")?.status).toBe("warning");
    expect(report.services.find((s) => s.service === "r2")?.status).toBe("warning");
    expect(report.services.find((s) => s.service === "queues")?.status).toBe("ok");
    expect(report.services.find((s) => s.service === "vectorize")).toMatchObject({ status: "unused", ratio: 0 });
    expect(report.alerts.some((a) => a.code === "headroom_critical_95" && a.service === "workers:requests/day")).toBe(true);
    expect(report.alerts.some((a) => a.code === "headroom_warning_80" && a.service === "d1:rows read/day")).toBe(true);
    expect(report.alerts.some((a) => a.code === "headroom_warning_80" && a.service === "r2:bytes")).toBe(true);
    // Unit costs visible (spend/1k units).
    expect(report.unitCosts).toMatchObject({ paidSpendUsd: 2.5, costPer1kStoriesUsd: 2.5, costPer1kClaimsUsd: 5, costPer1kHandoffsUsd: 25, costPer1kMcpCallsUsd: 50 });
    expect(report.unitCosts.note).toContain("$0 paid spend");
    // Vectorize positive usage with limit 0 -> critical.
    const vec = computeUsageHeadroom({ ...snapshot, vectorQueriesMonth: 1, workersRequests: 0, d1RowsRead: 0, r2StorageBytes: 0 }, policy);
    expect(vec.alerts.some((a) => a.code === "headroom_critical_95" && a.service === "vectorize:ops/month")).toBe(true);
    // Anomaly detection vs baseline (>2x and meaningful delta).
    expect(detectUsageAnomalies(snapshot, undefined)).toEqual([]);
    const anomalies = detectUsageAnomalies(
      { ...snapshot, workersRequests: 2000, r2StorageBytes: 5_000_000, queueOpsMonth: 500, d1StorageBytes: 100_000_000 },
      { ...snapshot, workersRequests: 800, r2StorageBytes: 1_000_000, queueOpsMonth: 0, d1StorageBytes: 99_000_000 },
    );
    expect(anomalies.some((a) => a.service === "workersRequests" && a.current === 2000 && a.baseline === 800 && a.ratio === 2.5)).toBe(true);
    expect(anomalies.some((a) => a.service === "r2StorageBytes")).toBe(true);
    expect(anomalies.some((a) => a.service === "queueOpsMonth" && a.baseline === 0)).toBe(true);
    expect(anomalies.some((a) => a.service === "d1StorageBytes")).toBe(false);
    const withAnomaly = computeUsageHeadroom({ ...snapshot, workersRequests: 2000, d1RowsRead: 0 }, policy, { baseline: { ...snapshot, workersRequests: 800 } });
    expect(withAnomaly.alerts.some((a) => a.code === "usage_anomaly" && a.service === "workersRequests")).toBe(true);

    // API dashboard: admin only; data assembled from store; env limit override triggers critical alert.
    const { store, pipeline, req, keys } = await setup();
    expect((await req("GET", "/api/v1/admin/usage/headroom")).status).toBe(401);
    expect((await req("GET", "/api/v1/admin/usage/headroom", { key: keys.reader })).status).toBe(403);
    const dash = await req("GET", "/api/v1/admin/usage/headroom", { key: keys.admin });
    expect(dash.status).toBe(200);
    expect(dash.json.version).toBe(USAGE_HEADROOM_VERSION);
    expect(dash.json.services.map((s: any) => s.service)).toEqual(["workers", "d1", "d1", "d1_storage", "r2", "queues", "vectorize"]);
    expect(dash.json.vectorQueriesMonth ?? dash.json.snapshot.vectorQueriesMonth).toBe(0);
    expect(dash.json.services.find((s: any) => s.service === "vectorize").status).toBe("unused");
    expect(dash.json.unitCosts).toHaveProperty("costPer1kStoriesUsd", 0);
    expect(dash.json.unitCosts).toHaveProperty("costPer1kClaimsUsd", 0);
    expect(dash.json.unitCosts).toHaveProperty("costPer1kHandoffsUsd", 0);
    expect(dash.json.unitCosts).toHaveProperty("costPer1kMcpCallsUsd", 0);
    expect(dash.json.snapshot.units.stories).toBe(pipeline.stories.length);
    expect(dash.json.providerComparison).toContain("Cloudflare dashboard");
    // Env override: Workers limit 1 -> after one mutating call, critical headroom alert appears.
    const tight = await setup({ env: { USAGE_WORKERS_REQUESTS_DAILY_LIMIT: "1", USAGE_WARN_RATIO: "0.5", USAGE_CRITICAL_RATIO: "0.95" } });
    const story = tight.pipeline.stories.find((s) => s.lifecycle === "active" && (s.scores?.risk.score ?? 0) < 85)!;
    const claim = await tight.req("POST", `/api/v1/stories/${story.id}/claim`, { key: tight.keys.agent, body: { intent: "meme" } });
    expect(claim.status).toBe(200);
    // Need a feedback call to be counted in api.call today as well (claim already records api.call today).
    const tightDash = await tight.req("GET", "/api/v1/admin/usage/headroom", { key: tight.keys.admin });
    expect(tightDash.status).toBe(200);
    const workersRow = tightDash.json.services.find((s: any) => s.service === "workers")!;
    expect(workersRow.limit).toBe(1);
    expect(workersRow.used).toBeGreaterThanOrEqual(1);
    expect(workersRow.status).toBe("critical");
    expect(tightDash.json.alerts.some((a: any) => a.code === "headroom_critical_95" && a.service.startsWith("workers:"))).toBe(true);
    const doc = readFileSync(path.join(root, "docs/ops/USAGE_HEADROOM.md"), "utf8");
    for (const term of ["PRJ-6103", "usage-headroom-v1", "Workers requests", "R2 storage", "unitCosts", "detectUsageAnomalies", "provider", "GET /api/v1/admin/usage/headroom"]) expect(doc, term).toContain(term);
  });
});

describe("UK-specific slang/humour detection and London-bias audit (PRJ-5793, PRJ-5797)", () => {
  it("calibrates UK relevance coverage + slang spans on the fixture and audits London skew tolerance", () => {
    const data = fixtureJson("evals/uk-relevance-eval.json") as {
      cases: { id: string; title: string; excerpt: string; expectedCoverage: string[]; expectedSlang: boolean; expectedSlangCategory?: string }[];
    };
    expect(data.cases.length).toBe(12);
    for (const c of data.cases) {
      const rel = computeUkRelevance(c.title, c.excerpt);
      expect(rel.version).toBe("uk-relevance-v1");
      const slang = detectUkSlang(c.title, c.excerpt);
      expect(slang.hasUkSlang, `${c.id} slang`).toBe(c.expectedSlang);
      if (c.expectedCoverage.length === 0) {
        expect(rel.evidence, c.id).toEqual([]);
        expect(rel.score).toBe(0);
        expect(rel.band).toBe("none");
        expect(slang.matches).toEqual([]);
      } else {
        expect(rel.evidence.length, c.id).toBeGreaterThan(0);
        expect(rel.score, c.id).toBeGreaterThan(0);
        for (const cov of c.expectedCoverage) expect(rel.coverage, `${c.id} coverage ${cov}`).toContain(cov);
      }
      if (c.expectedSlang) {
        expect(slang.categories, c.id).toContain(c.expectedSlangCategory);
        for (const m of slang.matches) {
          const text = m.field === "headline" ? c.title : c.excerpt;
          expect(text.slice(m.start, m.end).toLowerCase()).toBe(m.term.toLowerCase());
        }
      }
    }
    // Slang/humour adds explicit uk_slang_humour evidence to the story score.
    const slangCase = data.cases.find((c) => c.id === "uk7")!;
    const rel = computeUkRelevance(slangCase.title, slangCase.excerpt);
    expect(rel.evidence.some((e) => e.group === "uk_slang_humour" && e.axis === "culture")).toBe(true);
    expect(rel.evidence.some((e) => e.term === "cheeky")).toBe(true);
    const slang = detectUkSlang(slangCase.title, slangCase.excerpt);
    expect(slang.matches.map((m) => m.term)).toEqual(expect.arrayContaining(["cheeky", "brolly", "bloke", "faff", "telly"]));
    expect(slang.categories).toContain("slang");
    // Shared references category for Partygate / Bake Off / Eurovision.
    for (const id of ["uk8", "uk9", "uk10"]) {
      const c = data.cases.find((x) => x.id === id)!;
      expect(detectUkSlang(c.title, c.excerpt).categories).toContain("shared_reference");
    }
    // Span boundaries: no partial-word matches ("quidnunc" should not match "quid", "telly" not inside "intelligent"?).
    expect(detectUkSlang("A quidnunc writes about intelligent telly", null).matches.map((m) => m.term)).toEqual(["telly"]);

    // Balanced corpus passes the London/England skew audit with nation counts and slang share.
    const balanced = data.cases.filter((c) => ["uk1", "uk2", "uk3", "uk4", "uk5", "uk6", "uk7", "uk8", "uk11", "uk12"].includes(c.id)).map((c) => ({ title: c.title, excerpt: c.excerpt }));
    const audit = auditUkRelevanceSkew(balanced, { tolerance: 0.4 });
    expect(audit.evidenced).toBeGreaterThanOrEqual(7);
    expect(audit.withinTolerance).toBe(true);
    expect(audit.symmetryOk).toBe(true);
    expect(audit.londonBias).toMatchObject({ tolerance: 0.4, symmetryOk: true, withinTolerance: true });
    expect(audit.londonBias.londonOnlyShare).toBeLessThanOrEqual(0.4);
    expect(audit.londonBias.avgLondonOnly).toBeLessThanOrEqual(audit.londonBias.avgDevolvedOnly + 0.001);
    expect(audit.byNation.scotland).toBeGreaterThanOrEqual(1);
    expect(audit.byNation.wales).toBeGreaterThanOrEqual(1);
    expect(audit.byNation.northernIreland).toBeGreaterThanOrEqual(1);
    expect(audit.byNation.london).toBeGreaterThanOrEqual(1);
    expect(audit.byNation.ukWide).toBeGreaterThanOrEqual(1);
    expect(audit.byNation.englandOnly).toBeGreaterThanOrEqual(1);
    expect(audit.slang.itemsWithSlang).toBeGreaterThanOrEqual(1);
    expect(audit.slang.share).toBeGreaterThan(0);
    // Skewed corpus: London-only stories dominate -> audit flags unjustified skew.
    const skewed = [
      ...Array.from({ length: 8 }, () => ({ title: "London mayor announces tube strike transport plan", excerpt: "TfL warns commuters of disruption." })),
      { title: "Holyrood ministers announce Scotland rail plan", excerpt: "Scottish ministers set out funding." },
    ];
    const skewedAudit = auditUkRelevanceSkew(skewed, { tolerance: 0.4 });
    expect(skewedAudit.londonOnlyShare).toBeGreaterThan(0.4);
    expect(skewedAudit.withinTolerance).toBe(false);
    expect(skewedAudit.londonBias.withinTolerance).toBe(false);
    // Tolerance parameter respected: a generous tolerance accepts the skewed corpus, symmetry still checked.
    expect(auditUkRelevanceSkew(skewed, { tolerance: 0.95 }).withinTolerance).toBe(true);

    const doc = readFileSync(path.join(root, "docs/legal/UK_RELEVANCE_AUDIT.md"), "utf8");
    for (const term of ["PRJ-5793", "PRJ-5797", "detectUkSlang", "UK_SLANG_LEXICON", "auditUkRelevanceSkew", "londonBias", "byNation", "0.40", "uk-relevance-eval.json"]) expect(doc, term).toContain(term);
  });
});
