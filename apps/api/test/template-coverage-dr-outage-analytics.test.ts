import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  SOURCE_REGISTRY_SEED,
  SOURCE_OUTAGE_RUNBOOK,
  SOURCE_QUARANTINE_VERSION,
  MEME_TEMPLATES,
  MEME_TEMPLATE_REGISTRY_VERSION,
  evaluateTemplatePublishable,
  filterPublishableTemplates,
  auditMemeTemplateRegistry,
  ANALYTICS_TAXONOMY_VERSION,
  ANALYTICS_MIN_AGGREGATE_COUNT,
  ANALYTICS_RETENTION_DAYS,
  validateAnalyticsEvent,
  aggregateAnalyticsEvents,
  analyticsRetentionCutoff,
  quarantineElapsedSeconds,
  type AnalyticsEvent,
  type Feed,
  type FeedItem,
  type Publisher,
  type Story,
  type SourceRegistry,
} from "@biaslens/shared";
import { runPipeline } from "@biaslens/core";
import { parseFeedXml, SafeFetcher } from "@biaslens/ingestion";
import { createApp } from "../src/app";
import { MemoryStore } from "../src/store";
import { makeApiKeyRecord } from "../src/auth";
import { createBackupSnapshot, hashBackupData, restoreBackupSnapshot, runRestoreDrill } from "../src/backup";
import { runIngestion } from "../src/ingest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const fixture = (p: string) => readFileSync(path.join(root, "fixtures", p), "utf8");
const NOW = new Date("2026-12-28T12:30:00Z");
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
  if (!opts.store) {
    // ensure stores created externally have data too
  }
  const admin = await makeApiKeyRecord({ agent: "opencode", scopes: ["admin", "stories:read"], key: "bl_live_adm2_tco_secret_01" });
  const agent = await makeApiKeyRecord({ agent: "meme-agent", scopes: ["stories:read", "stories:claim", "feedback:write", "handoff:write"], key: "bl_live_mem2_tco_secret_02" });
  const reader = await makeApiKeyRecord({ agent: "reader", scopes: ["stories:read"], key: "bl_live_rdr2_tco_secret_03" });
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

describe("Meme template & image licensing provenance register (PRJ-6163)", () => {
  it("blocks expired/unknown/unlicensed templates and passes the register + brief format gate", async () => {
    expect(MEME_TEMPLATES.length).toBeGreaterThanOrEqual(8);
    for (const t of MEME_TEMPLATES) {
      expect(t.provenance).not.toBe("unknown");
      expect(t.provenance).not.toBe("unlicensed");
      expect(t.licence.length).toBeGreaterThan(0);
      expect(t.source.length).toBeGreaterThan(0);
      expect(t.allowedCommercialUse).toBe(true);
      expect(t.expiresAt).toBeNull();
    }
    const audit = auditMemeTemplateRegistry(MEME_TEMPLATES, NOW);
    expect(audit.version).toBe(MEME_TEMPLATE_REGISTRY_VERSION);
    expect(audit.allHaveProvenanceRecord).toBe(true);
    expect(audit.blocked).toEqual([]);
    expect(audit.counts.publishable).toBe(MEME_TEMPLATES.length);
    const base = MEME_TEMPLATES[0];
    // Unknown template id / missing record cannot be published.
    const missing = evaluateTemplatePublishable(undefined, NOW);
    expect(missing.publishable).toBe(false);
    expect(missing.reasons.join(" ")).toContain("unknown templates cannot be published");
    // Expired licence cannot be published.
    const expired = evaluateTemplatePublishable({ ...base, id: "expired-stock", expiresAt: "2026-12-01T00:00:00Z" }, NOW);
    expect(expired.publishable).toBe(false);
    expect(expired.status).toBe("expired");
    expect(expired.reasons.join(" ")).toContain("expired");
    // Unknown provenance / unlicensed / missing licence / no commercial use / quarantined all blocked with reasons.
    for (const bad of [
      { ...base, id: "u1", provenance: "unknown" as const },
      { ...base, id: "u2", provenance: "unlicensed" as const },
      { ...base, id: "u3", licence: "" },
      { ...base, id: "u4", allowedCommercialUse: false },
      { ...base, id: "u5", status: "quarantined" as const },
      { ...base, id: "u6", source: "" },
    ]) {
      const res = evaluateTemplatePublishable(bad, NOW);
      expect(res.publishable, bad.id).toBe(false);
      expect(res.reasons.length, bad.id).toBeGreaterThan(0);
    }
    // Unknown / expired ids are filtered out; only publishable ids remain.
    const registry = [...MEME_TEMPLATES, { ...base, id: "expired-stock", expiresAt: "2026-12-01T00:00:00Z" }];
    const allowed = filterPublishableTemplates(["headline-remix", "expired-stock", "does-not-exist", "halftone-pattern-cc0"], NOW, registry);
    expect(allowed).toEqual(["headline-remix", "halftone-pattern-cc0"]);

    const { req, pipeline } = await setup();
    const res = await req("GET", "/api/v1/meme-templates");
    expect(res.status).toBe(200);
    expect(res.json.version).toBe(MEME_TEMPLATE_REGISTRY_VERSION);
    expect(res.json.allHaveProvenanceRecord).toBe(true);
    expect(res.json.blocked).toEqual([]);
    expect(res.json.templates.every((t: any) => t.publishable === true && t.blockReasons.length === 0)).toBe(true);
    expect(res.json.counts.withProvenanceRecord).toBe(res.json.counts.total);
    // Brief suggested formats only ever contain publishable template ids.
    const story = pipeline.stories.find((s) => s.lifecycle === "active" && (s.scores?.risk.score ?? 0) < 85)!;
    const brief = await req("GET", `/api/v1/stories/${story.id}/brief?preset=meme-hunt&mode=full`);
    expect(brief.status).toBe(200);
    const ids = new Set(MEME_TEMPLATES.filter((t) => evaluateTemplatePublishable(t, NOW).publishable).map((t) => t.id));
    for (const fmt of brief.json.brief.suggestedFormats as string[]) expect(ids.has(fmt), fmt).toBe(true);
    const doc = readFileSync(path.join(root, "docs/legal/MEME_TEMPLATE_LICENSING.md"), "utf8");
    for (const term of ["PRJ-6163", "meme-templates-v1", "provenance", "expired", "GET /api/v1/meme-templates", "cannot be published"]) expect(doc, term).toContain(term);
  });
});

describe("Coverage gates and flaky-test quarantine (PRJ-6159)", () => {
  it("enforces >=80% line coverage on safety-critical modules and 14-day auto-expiring quarantine entries", async () => {
    // @ts-expect-error - plain .mjs helper scripts have no type declarations
    const cov: any = await import(`../../../scripts/check-coverage.mjs`);
    // @ts-expect-error - plain .mjs helper scripts have no type declarations
    const fq: any = await import(`../../../scripts/check-flaky-quarantine.mjs`);
    const okSummary: Record<string, any> = {
      total: { lines: { pct: 90 } },
      "C:/repo/packages/core/src/ranking.ts": { lines: { pct: 95 }, branches: { pct: 70 } },
      "C:/repo/packages/core/src/controversy.ts": { lines: { pct: 100 }, branches: { pct: 90 } },
      "C:/repo/packages/core/src/checkWorthiness.ts": { lines: { pct: 94 }, branches: { pct: 65 } },
      "C:/repo/apps/api/src/service.ts": { lines: { pct: 90 }, branches: { pct: 75 } },
      "C:/repo/packages/shared/src/abuse.ts": { lines: { pct: 83.3 }, branches: { pct: 82 } },
      "C:/repo/packages/shared/src/reputation.ts": { lines: { pct: 100 }, branches: { pct: 91 } },
      "C:/repo/packages/shared/src/weeklyDigest.ts": { lines: { pct: 97.7 }, branches: { pct: 89 } },
      "C:/repo/packages/shared/src/incidents.ts": { lines: { pct: 97.8 }, branches: { pct: 84 } },
    };
    const pass = cov.evaluateCoverage(okSummary);
    expect(pass.version).toBe("coverage-gate-v1");
    expect(pass.ok).toBe(true);
    expect(pass.minLines).toBe(80);
    expect(pass.modules.filter((m: any) => m.met).length).toBe(cov.REQUIRED_SAFETY_MODULES.length);
    // Below 80% or missing module fails.
    const low = cov.evaluateCoverage({ ...okSummary, "C:/repo/packages/shared/src/abuse.ts": { lines: { pct: 79.9 }, branches: { pct: 80 } } });
    expect(low.ok).toBe(false);
    expect(low.failures.join(" ")).toContain("abuse-guardrails");
    const missingMod = { ...okSummary };
    delete missingMod["C:/repo/packages/core/src/ranking.ts"];
    const miss = cov.evaluateCoverage(missingMod);
    expect(miss.ok).toBe(false);
    expect(miss.failures.join(" ")).toContain("ranking");
    // CLI works on fixture files (and fails closed when summary missing).
    const tmp = mkdtempSync(path.join(tmpdir(), "biaslens-cov-"));
    try {
      const goodFile = path.join(tmp, "good.json");
      const badFile = path.join(tmp, "bad.json");
      writeFileSync(goodFile, JSON.stringify(okSummary));
      writeFileSync(badFile, JSON.stringify({ ...okSummary, "C:/repo/packages/core/src/controversy.ts": { lines: { pct: 40 } } }));
      const run = (args: string[]) => spawnSync(process.execPath, [path.join(root, "scripts/check-coverage.mjs"), ...args], { cwd: root, encoding: "utf8", timeout: 60_000 });
      expect(run([goodFile]).status).toBe(0);
      const bad = run([badFile]);
      expect(bad.status).toBe(1);
      expect(bad.stderr).toContain("line coverage 40% < 80%");
      expect(run([path.join(tmp, "nope.json")]).status).toBe(1);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
    // Config + scripts + CI wired.
    const vitestCfg = readFileSync(path.join(root, "apps/api/vitest.config.ts"), "utf8");
    expect(vitestCfg).toContain('provider: "v8"');
    expect(vitestCfg).toContain("packages/shared/src/abuse.ts");
    expect(vitestCfg).toContain("src/service.ts");
    const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
    expect(pkg.scripts["test:coverage"]).toContain("check-coverage.mjs");
    expect(pkg.scripts["check:quarantine"]).toBe("node scripts/check-flaky-quarantine.mjs");
    expect(pkg.scripts["report:quarantine"]).toBe("node scripts/check-flaky-quarantine.mjs --report");
    expect(pkg.devDependencies["@vitest/coverage-v8"]).toBe("5.1.2");
    const ci = readFileSync(path.join(root, ".github/workflows/ci.yml"), "utf8");
    expect(ci).toContain("npm run test:coverage");
    expect(ci).toContain("npm run check:quarantine");

    // Flaky quarantine rules: valid entry passes; expired / >14 days / missing owner / duplicate fail; expiry warning <=3 days.
    const now = new Date("2026-12-28T12:00:00Z");
    const valid = fq.evaluateQuarantine(
      { version: "flaky-quarantine-v1", maxDays: 14, entries: [{ testId: "api::flaky test", workspace: "apps/api", owner: "opencode", reason: "timing race in webhook retry test", quarantinedAt: "2026-12-20T00:00:00Z" }] },
      now,
    );
    expect(valid.ok).toBe(true);
    expect(valid.report[0]).toMatchObject({ testId: "api::flaky test", owner: "opencode", expired: false, daysRemaining: 5.5 });
    expect(valid.report[0].expiresAt).toBe("2027-01-03T00:00:00.000Z");
    const expired = fq.evaluateQuarantine({ version: "flaky-quarantine-v1", maxDays: 14, entries: [{ testId: "api::old", owner: "opencode", reason: "old flake", quarantinedAt: "2026-12-01T00:00:00Z" }] }, now);
    expect(expired.ok).toBe(false);
    expect(expired.errors.join(" ")).toContain("expired");
    const tooLong = fq.evaluateQuarantine({ version: "flaky-quarantine-v1", maxDays: 14, entries: [{ testId: "api::long", owner: "opencode", reason: "long flake", quarantinedAt: "2026-12-27T00:00:00Z", expiresAt: "2027-01-20T00:00:00Z" }] }, now);
    expect(tooLong.ok).toBe(false);
    expect(tooLong.errors.join(" ")).toContain("exceeds the 14-day");
    const noOwner = fq.evaluateQuarantine({ version: "flaky-quarantine-v1", maxDays: 14, entries: [{ testId: "api::nobody", owner: "", reason: "no owner", quarantinedAt: "2026-12-27T00:00:00Z" }] }, now);
    expect(noOwner.ok).toBe(false);
    expect(noOwner.errors.join(" ")).toContain("owner is required");
    const dup = fq.evaluateQuarantine({ version: "flaky-quarantine-v1", maxDays: 14, entries: [{ testId: "api::dup", owner: "a", reason: "first", quarantinedAt: "2026-12-27T00:00:00Z" }, { testId: "api::dup", owner: "b", reason: "second", quarantinedAt: "2026-12-27T00:00:00Z" }] }, now);
    expect(dup.ok).toBe(false);
    expect(dup.errors.join(" ")).toContain("duplicate");
    const warn = fq.evaluateQuarantine({ version: "flaky-quarantine-v1", maxDays: 14, entries: [{ testId: "api::soon", owner: "a", reason: "expiring", quarantinedAt: "2026-12-20T00:00:00Z" }] }, new Date("2026-12-31T12:00:00Z"));
    expect(warn.ok).toBe(true);
    expect(warn.warnings.length).toBe(1);
    // CLI: shipped registry passes; expired fixture exits 1; weekly report output.
    const qrun = (args: string[]) => spawnSync(process.execPath, [path.join(root, "scripts/check-flaky-quarantine.mjs"), ...args], { cwd: root, encoding: "utf8", timeout: 60_000 });
    const shipped = qrun(["--json"]);
    expect(shipped.status, shipped.stderr).toBe(0);
    const shippedJson = JSON.parse(shipped.stdout);
    expect(shippedJson.maxDays).toBe(14);
    expect(shippedJson.ok).toBe(true);
    const qtmp = mkdtempSync(path.join(tmpdir(), "biaslens-fq-"));
    try {
      const expiredFile = path.join(qtmp, "expired.json");
      writeFileSync(expiredFile, JSON.stringify({ version: "flaky-quarantine-v1", maxDays: 14, entries: [{ testId: "api::stale", owner: "opencode", reason: "stale flake", quarantinedAt: "2026-11-01T00:00:00Z" }] }));
      const bad = qrun(["--file", expiredFile, "--now", "2026-12-28T00:00:00Z"]);
      expect(bad.status).toBe(1);
      expect(bad.stderr).toContain("expired");
      const report = qrun(["--file", expiredFile, "--now", "2026-11-05T00:00:00Z", "--report"]);
      expect(report.status).toBe(0);
      expect(report.stdout).toContain("Weekly flaky-test quarantine report");
      expect(report.stdout).toContain("api::stale");
    } finally {
      rmSync(qtmp, { recursive: true, force: true });
    }
    const doc = readFileSync(path.join(root, "docs/ops/TEST_COVERAGE_AND_QUARANTINE.md"), "utf8");
    for (const term of ["PRJ-6159", "80%", "test:coverage", "14 days", "check:quarantine", "report:quarantine", "auto-expire"]) expect(doc, term).toContain(term);
  });
});

describe("Backup / restore / disaster-recovery drill (PRJ-6215)", () => {
  it("snapshots and restores data with intact moderation/audit/claims history and meets RTO/RPO targets", async () => {
    const pipeline = fixturePipeline();
    const source = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [] });
    // Seed API key (must NOT be in backup), claim, feedback, moderation lifecycle, correction, override, audit events.
    const keyRec = await makeApiKeyRecord({ agent: "meme-agent", scopes: ["stories:claim", "feedback:write"], key: "bl_live_bkp1_secret_key_01" });
    await source.saveApiKey(keyRec.record);
    const story = pipeline.stories.find((s) => s.lifecycle === "active" && (s.scores?.risk.score ?? 0) < 85)!;
    const cluster = pipeline.clusters.find((c) => c.representativeArticleId === story.id) ?? pipeline.clusters[0];
    const other = pipeline.clusters.find((c) => c.id !== cluster.id) ?? cluster;
    await source.saveClaim({ claimId: "clm_bkp1", storyId: story.id, clusterId: cluster.id, agent: "meme-agent", intent: "meme", status: "converted", createdAt: "2026-12-28T11:00:00Z", expiresAt: "2026-12-28T11:30:00Z", releasedAt: null, idempotencyKey: null, targetSlot: null, agentProfile: null, requestId: "req_bkp1" });
    await source.addFeedback({ feedbackId: "fb_bkp1", storyId: story.id, claimId: "clm_bkp1", agent: "meme-agent", reasonCode: "great", outcome: "posted", postedUrl: "https://meme.humza.website/p/bkp-1", note: "backup test", createdAt: "2026-12-28T11:10:00Z" });
    await source.setClusterLifecycle(other.id, "quarantined");
    await source.saveCorrection({ id: "cor_bkp1", sourceId: other.sourceIds[0], clusterId: other.id, storyId: other.representativeArticleId, type: "correction", severity: "minor", originalHeadline: other.representativeHeadline, correctedHeadline: `${other.representativeHeadline} corrected`, note: "backup test", sourceUrl: "https://www.bbc.co.uk/news/bkp-correction", publishedAt: "2026-12-28T10:00:00Z", detectedAt: "2026-12-28T11:20:00Z", responseTimeMinutes: 80, createdBy: "opencode" });
    await source.saveLabelOverride({
      overrideId: "ov_bkp1",
      version: "overrides-v1",
      targetType: "cluster",
      clusterId: other.id,
      storyId: null,
      value: "reviewed",
      reason: "backup test",
      author: "opencode",
      createdAt: "2026-12-28T11:25:00Z",
      expiresAt: null,
      status: "active",
      revokedAt: null,
      expiredAt: null,
      provenance: { version: "overrides-v1", rule: "unit-test fixture" },
    });
    await source.addAuditEvent({ ts: "2026-12-28T11:25:00Z", actor: "opencode", actorProfile: null, action: "moderation.review", targetType: "cluster", targetId: other.id, meta: { decision: "quarantine" }, requestId: "req_bkp1" });

    const snapshot = await createBackupSnapshot(source, { now: new Date("2026-12-28T12:20:00Z"), source: "unit-test" });
    expect(snapshot.version).toBe("backup-v1");
    expect(snapshot.data.stories.length).toBe(pipeline.stories.length);
    expect(snapshot.data.claims).toHaveLength(1);
    expect(snapshot.data.feedback).toHaveLength(1);
    expect(snapshot.data.corrections).toHaveLength(1);
    expect(snapshot.data.labelOverrides).toHaveLength(1);
    expect(snapshot.data.auditEvents.some((e) => e.action === "moderation.review")).toBe(true);
    expect(JSON.stringify(snapshot.data)).not.toContain(keyRec.record.hash);
    expect("apiKeys" in snapshot.data).toBe(false);
    const originalHash = hashBackupData(snapshot.data);
    // Tamper detection: changing archived data changes the hash.
    const tampered = { ...snapshot, data: { ...snapshot.data, auditEvents: [] } };
    expect(hashBackupData(tampered.data)).not.toBe(originalHash);

    const restoredStore = new MemoryStore();
    const restored = await restoreBackupSnapshot(snapshot, restoredStore);
    expect(restored.intact).toBe(true);
    expect(restored.auditHistoryIntact).toBe(true);
    expect(restored.moderationHistoryIntact).toBe(true);
    expect(restored.claimsHistoryIntact).toBe(true);
    expect(restored.afterHash).toBe(originalHash);
    expect(restored.restored).toMatchObject({ stories: pipeline.stories.length, clusters: pipeline.clusters.length, claims: 1, feedback: 1, auditEvents: 1, corrections: 1, labelOverrides: 1 });
    // Restored store actually contains moderation + audit + claim history (not just counts).
    expect((await restoredStore.getCluster(other.id))?.lifecycle).toBe("quarantined");
    expect((await restoredStore.listCorrections({ clusterId: other.id })).length).toBe(1);
    expect((await restoredStore.listAuditEvents(50)).some((e) => e.action === "moderation.review" && e.requestId === "req_bkp1")).toBe(true);
    expect((await restoredStore.getClaim("clm_bkp1"))?.status).toBe("converted");
    expect((await restoredStore.listFeedback(story.id)).length).toBe(1);
    expect((await restoredStore.listApiKeys()).length).toBe(0); // secrets not restored from logical backup

    // Restore drill: backup taken 4 min earlier -> RPO 4 <= 10, fast in-memory restore -> RTO <= 30; passes.
    const drill = await runRestoreDrill({ sourceStore: source, targetStore: new MemoryStore(), now: NOW, backupAt: new Date(NOW.getTime() - 4 * 60_000), env: { DR_RTO_MINUTES: "30", DR_RPO_MINUTES: "10" } });
    expect(drill.passed).toBe(true);
    expect(drill.intact).toBe(true);
    expect(drill.auditHistoryIntact).toBe(true);
    expect(drill.moderationHistoryIntact).toBe(true);
    expect(drill.rpoMinutes).toBe(4);
    expect(drill.meetsRpo).toBe(true);
    expect(drill.meetsRto).toBe(true);
    expect(drill.rtoMinutes).toBeLessThanOrEqual(30);
    expect(drill.restore.restored.corrections).toBe(1);
    // RPO breach: snapshot 15 min old against a 10 min target fails.
    const rpoBreach = await runRestoreDrill({ sourceStore: source, targetStore: new MemoryStore(), now: NOW, backupAt: new Date(NOW.getTime() - 15 * 60_000), env: { DR_RPO_MINUTES: "10" } });
    expect(rpoBreach.meetsRpo).toBe(false);
    expect(rpoBreach.passed).toBe(false);
    // RTO breach via simulated slow restore clock (5 minutes vs 4 minute target).
    let tick = 0;
    const slowClock = () => {
      const v = tick;
      tick += 5 * 60_000;
      return v;
    };
    const rtoBreach = await runRestoreDrill({ sourceStore: source, targetStore: new MemoryStore(), now: NOW, backupAt: NOW, env: { DR_RTO_MINUTES: "4" }, clockMs: slowClock });
    expect(rtoBreach.rtoMinutes).toBe(5);
    expect(rtoBreach.meetsRto).toBe(false);
    expect(rtoBreach.passed).toBe(false);

    // Script + committed reports/docs.
    const cli = spawnSync(process.execPath, [path.join(root, "node_modules/tsx/dist/cli.mjs"), path.join(root, "scripts/dr-drill.ts"), "--json"], { cwd: root, encoding: "utf8", timeout: 60_000 });
    expect(cli.status, cli.stderr).toBe(0);
    const parsed = JSON.parse(cli.stdout);
    expect(parsed.passed).toBe(true);
    expect(parsed.restore.restored.auditEvents).toBeGreaterThanOrEqual(2);
    expect(parsed.restore.moderationHistoryIntact).toBe(true);
    const report = readFileSync(path.join(root, "docs/ops/DR_DRILL_REPORT.md"), "utf8");
    for (const term of ["PRJ-6215", "PASS", "RTO", "RPO", "Moderation history intact", "Audit history intact"]) expect(report, term).toContain(term);
    const doc = readFileSync(path.join(root, "docs/ops/BACKUP_DR.md"), "utf8");
    for (const term of ["PRJ-6215", "dr:drill", "DR_RTO_MINUTES", "DR_RPO_MINUTES", "DR_DRILL_REPORT.md"]) expect(doc, term).toContain(term);
  });
});

describe("Runbook + implementation: source feed outage or poisoning quarantine (PRJ-6213)", () => {
  it("quarantines within <15 min, hides/rebalances the source with banner, skips ingestion and releases cleanly", async () => {
    expect(SOURCE_OUTAGE_RUNBOOK.version).toBe(SOURCE_QUARANTINE_VERSION);
    expect(SOURCE_OUTAGE_RUNBOOK.targetQuarantineMinutes).toBe(15);
    expect(SOURCE_OUTAGE_RUNBOOK.publisherContactTemplate).toContain("{sourceName}");
    expect(SOURCE_OUTAGE_RUNBOOK.postIncidentReviewTemplate).toContain("elapsedSeconds");
    expect(quarantineElapsedSeconds("2026-12-28T12:25:00Z", "2026-12-28T12:30:00Z")).toBe(300);
    expect(quarantineElapsedSeconds(null, "2026-12-28T12:30:00Z")).toBe(0);

    const { store, req, keys } = await setup();
    // Auth + validation.
    expect((await req("POST", "/api/v1/admin/sources/bbc-news/quarantine", { body: { reason: "test" } })).status).toBe(401);
    expect((await req("POST", "/api/v1/admin/sources/bbc-news/quarantine", { key: keys.reader, body: { reason: "test" } })).status).toBe(403);
    expect((await req("POST", "/api/v1/admin/sources/not-a-source/quarantine", { key: keys.admin, body: { reason: "poisoned feed" } })).status).toBe(404);
    expect((await req("POST", "/api/v1/admin/sources/bbc-news/quarantine", { key: keys.admin, body: { reason: "" } })).status).toBe(400);
    // Before quarantine: feed has BBC stories, search sees BBC.
    const searchBefore = await req("GET", "/api/v1/stories?limit=50&mode=compact");
    expect(searchBefore.json.items.some((i: any) => i.story.sourceId === "bbc-news")).toBe(true);
    // Quarantine 5 minutes after detection.
    const detectedAt = new Date(NOW.getTime() - 5 * 60_000).toISOString();
    const q = await req("POST", "/api/v1/admin/sources/bbc-news/quarantine", { key: keys.admin, headers: { "X-Request-Id": "trace-quarantine-01" }, body: { reason: "Injected/duplicate headlines in feed", incidentOpenedAt: detectedAt } });
    expect(q.status).toBe(200);
    expect(q.json.version).toBe(SOURCE_QUARANTINE_VERSION);
    expect(q.json.withinTarget).toBe(true);
    expect(q.json.elapsedSeconds).toBe(300);
    expect(q.json.targetMinutes).toBe(15);
    expect(q.json.quarantine).toMatchObject({ sourceId: "bbc-news", reason: "Injected/duplicate headlines in feed", quarantinedBy: "opencode", releasedAt: null, releasedBy: null });
    expect(q.json.rebalance.affectedClusters).toBeGreaterThan(0);
    expect(q.json.rebalance.clustersRetainedWithOtherSources + q.json.rebalance.clustersHidden).toBe(q.json.rebalance.affectedClusters);
    // Audit recorded with request id.
    const audit = await req("GET", "/api/v1/admin/audit/trace/trace-quarantine-01", { key: keys.admin });
    expect(audit.json.items.some((e: any) => e.action === "source.quarantined" && e.targetId === "bbc-news")).toBe(true);

    // Feed + search hide BBC stories, keep other outlets and expose sourceBanner.
    const feed = await req("GET", "/api/v1/feed?preset=balanced");
    expect(feed.status).toBe(200);
    expect(feed.json.sourceBanner).toMatchObject({ type: "source_quarantine", active: true });
    expect(feed.json.sourceBanner.sources).toContain("bbc-news");
    expect(feed.json.sourceBanner.message).toContain("temporarily quarantined");
    const searchDuring = await req("GET", "/api/v1/stories?limit=50&mode=compact");
    const duringItems = searchDuring.json.items as any[];
    expect(duringItems.length).toBeGreaterThan(0);
    expect(duringItems.some((i) => i.story.sourceId === "bbc-news")).toBe(false);
    expect(duringItems.some((i) => i.story.sourceId === "the-guardian")).toBe(true);
    expect(searchDuring.json.sourceBanner.sources).toContain("bbc-news");
    // Status page/JSON banner + admin list.
    const status = await req("GET", "/api/v1/status/incidents");
    expect(status.json.quarantinedSources.map((x: any) => x.sourceId)).toContain("bbc-news");
    expect(status.json.status).toBe("degraded");
    expect(status.json.components.find((c: any) => c.id === "sources").status).toBe("degraded");
    const page = await req("GET", "/status");
    expect(page.text).toContain("Source temporarily quarantined");
    expect(page.text).toContain("BBC News");
    const list = await req("GET", "/api/v1/admin/sources/quarantines", { key: keys.admin });
    expect(list.json.counts).toMatchObject({ total: 1, active: 1 });
    expect(list.json.active[0].sourceId).toBe("bbc-news");
    expect((await req("GET", "/api/v1/admin/sources/quarantines", { key: keys.reader })).status).toBe(403);

    // Ingestion skips the quarantined source's feed.
    let feedFetches = 0;
    const reg: SourceRegistry = { ...SOURCE_REGISTRY_SEED, feeds: [bbcFeed] };
    const fetcher = new SafeFetcher({
      perHostMinIntervalMs: 0,
      retries: 0,
      fetchImpl: async (url: string) => {
        if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /\n", { status: 200, headers: { "content-type": "text/plain" } });
        if (url === bbcFeed.url) {
          feedFetches++;
          return new Response(fixture("rss/bbc-world.xml"), { status: 200, headers: { "content-type": "application/rss+xml" } });
        }
        return new Response("", { status: 404 });
      },
    });
    const run = await runIngestion({ store, registry: reg, env: {}, now: () => NOW, fetcher, forceAll: true });
    expect(run.feedsAttempted).toBe(0);
    expect(feedFetches).toBe(0);

    // Release: source restored, banners clear, audit recorded.
    const rel = await req("DELETE", "/api/v1/admin/sources/bbc-news/quarantine", { key: keys.admin, headers: { "X-Request-Id": "trace-release-01" } });
    expect(rel.status).toBe(200);
    expect(rel.json.quarantine.releasedAt).toBeTruthy();
    expect(rel.json.quarantine.releasedBy).toBe("opencode");
    expect((await req("DELETE", "/api/v1/admin/sources/bbc-news/quarantine", { key: keys.admin })).status).toBe(404);
    const searchAfter = await req("GET", "/api/v1/stories?limit=50&mode=compact");
    expect(searchAfter.json.items.some((i: any) => i.story.sourceId === "bbc-news")).toBe(true);
    expect(searchAfter.json.sourceBanner).toBeUndefined();
    const feedAfter = await req("GET", "/api/v1/feed?preset=balanced");
    expect(feedAfter.json.sourceBanner).toBeUndefined();
    const statusAfter = await req("GET", "/api/v1/status/incidents");
    expect(statusAfter.json.quarantinedSources).toEqual([]);
    const pageAfter = await req("GET", "/status");
    expect(pageAfter.text).not.toContain("Source temporarily quarantined");
    const audit2 = await req("GET", "/api/v1/admin/audit/trace/trace-release-01", { key: keys.admin });
    expect(audit2.json.items.some((e: any) => e.action === "source.quarantine_released" && e.targetId === "bbc-news")).toBe(true);

    // Game-day script + committed report + runbook doc.
    const gd = spawnSync(process.execPath, [path.join(root, "node_modules/tsx/dist/cli.mjs"), path.join(root, "scripts/game-day-source-outage.ts"), "--json"], { cwd: root, encoding: "utf8", timeout: 90_000 });
    expect(gd.status, gd.stderr).toBe(0);
    const parsed = JSON.parse(gd.stdout);
    expect(parsed.passed).toBe(true);
    expect(parsed.checks).toMatchObject({ quarantinedWithin15Min: true, bannerOnFeed: true, bannerOnStatusJson: true, bbcHiddenFromSearch: true, guardianStillVisible: true, rebalanceReported: true, releasedRestoresSource: true, publisherTemplateReady: true });
    expect(parsed.elapsedSeconds).toBeLessThan(900);
    const gameDayReport = readFileSync(path.join(root, "docs/ops/SOURCE_OUTAGE_GAME_DAY_REPORT.md"), "utf8");
    expect(gameDayReport).toContain("PRJ-6213");
    expect(gameDayReport).toContain("PASS");
    const runbook = readFileSync(path.join(root, "docs/ops/RUNBOOK_SOURCE_OUTAGE.md"), "utf8");
    for (const term of ["PRJ-6213", "< 15 minutes", "quarantine", "rebalance", "publisherContactTemplate", "postIncidentReviewTemplate", "GAME_DAY"]) expect(runbook, term).toContain(term);
  });
});

describe("Privacy-preserving analytics event taxonomy & aggregate dashboards (PRJ-6206)", () => {
  it("validates consent-gated allowlisted events, rejects political-profile/free-text fields and only returns k-anonymised aggregates", async () => {
    const iso = NOW.toISOString();
    const valid = { event: "page_view", ts: iso, consent: true, props: { route: "/", surface: "web", viewport: "mobile" } };
    const ok = validateAnalyticsEvent(valid);
    expect(ok.ok).toBe(true);
    expect(ok.violations).toEqual([]);
    // Rejections: missing consent, non-allowlisted fields, identifiers, political/profile fields, free text, unknown props/enums/events.
    const badCases: { name: string; input: unknown; expectTerm?: string }[] = [
      { name: "no consent", input: { ...valid, consent: false }, expectTerm: "consent" },
      { name: "political top-level", input: { ...valid, politicalView: "left" }, expectTerm: "forbidden" },
      { name: "bias field", input: { ...valid, props: { ...valid.props, biasScore: 10 } }, expectTerm: "forbidden" },
      { name: "party field", input: { ...valid, props: { ...valid.props, partyAffinity: "x" } }, expectTerm: "forbidden" },
      { name: "email identifier", input: { ...valid, props: { ...valid.props, email: "a@b.c" } }, expectTerm: "forbidden" },
      { name: "userId", input: { ...valid, props: { ...valid.props, userId: "u1" } }, expectTerm: "forbidden" },
      { name: "free-text note", input: { ...valid, props: { ...valid.props, note: "some private text" } }, expectTerm: "forbidden" },
      { name: "route disallowed for event", input: { event: "feedback_submitted", ts: iso, consent: true, props: { route: "/", surface: "web" } }, expectTerm: "not allowed" },
      { name: "bad route enum", input: { ...valid, props: { ...valid.props, route: "/admin/secret" } }, expectTerm: "route" },
      { name: "unknown event", input: { event: "political_profile_build", ts: iso, consent: true, props: {} }, expectTerm: "event" },
      { name: "free text top-level", input: { ...valid, query: "who voted for" }, expectTerm: "forbidden" },
    ];
    for (const c of badCases) {
      const r = validateAnalyticsEvent(c.input);
      expect(r.ok, c.name).toBe(false);
      expect(r.event, c.name).toBeNull();
      expect(r.violations.join(" "), c.name).toContain(c.expectTerm!);
    }
    expect(validateAnalyticsEvent({ ...valid, event: "feedback_submitted", props: { surface: "api", outcome: "ok" } }).ok).toBe(true);
    expect(ANALYTICS_MIN_AGGREGATE_COUNT).toBe(5);
    expect(ANALYTICS_RETENTION_DAYS).toBe(30);
    expect(analyticsRetentionCutoff(NOW)).toBe("2026-11-28T12:30:00.000Z");

    // Aggregation: only counts; cells below 5 suppressed; no per-user/session data exists.
    const events: AnalyticsEvent[] = [
      ...Array.from({ length: 6 }, () => ({ event: "page_view" as const, ts: iso, consent: true as const, props: { route: "/" as const, surface: "web" as const, viewport: "mobile" as const } })),
      { event: "page_view" as const, ts: iso, consent: true as const, props: { route: "/story/:id" as const, surface: "web" as const, viewport: "mobile" as const } },
      { event: "page_view" as const, ts: iso, consent: true as const, props: { route: "/story/:id" as const, surface: "web" as const, viewport: "mobile" as const } },
    ];
    const agg = aggregateAnalyticsEvents(events, { minCount: 5 });
    expect(agg.version).toBe(ANALYTICS_TAXONOMY_VERSION);
    expect(agg.aggregatesOnly).toBe(true);
    expect(agg.totalEvents).toBe(8);
    expect(agg.minAggregateCount).toBe(5);
    expect(agg.retentionDays).toBe(30);
    const routeAll = agg.groups.find((g) => g.event === "page_view" && g.dimension === "route" && g.value === "/");
    expect(routeAll).toMatchObject({ count: 6, suppressed: false });
    const routeStory = agg.groups.find((g) => g.event === "page_view" && g.dimension === "route" && g.value === "/story/:id");
    expect(routeStory).toMatchObject({ count: null, suppressed: true });
    expect(agg.suppressedGroups).toBeGreaterThanOrEqual(1);
    expect(agg.groups.some((g) => g.dimension === "userId" || g.dimension === "session")).toBe(false);

    // API: admin-only taxonomy + aggregate endpoint (raw events never echoed/stored).
    const { store, req, keys } = await setup();
    expect((await req("GET", "/api/v1/admin/analytics/taxonomy")).status).toBe(401);
    expect((await req("GET", "/api/v1/admin/analytics/taxonomy", { key: keys.reader })).status).toBe(403);
    const tax = await req("GET", "/api/v1/admin/analytics/taxonomy", { key: keys.admin });
    expect(tax.status).toBe(200);
    expect(tax.json).toMatchObject({ version: ANALYTICS_TAXONOMY_VERSION, consentRequired: true, identifiersAllowed: false, politicalProfileFieldsAllowed: false, freeTextAllowed: false, minAggregateCount: 5, retentionDays: 30 });
    expect(tax.json.forbiddenFieldTerms).toEqual(expect.arrayContaining(["bias", "political", "vote", "email", "userid"]));
    expect(tax.json.events).toContain("page_view");
    const payload = {
      events: [
        ...Array.from({ length: 6 }, () => valid),
        { ...valid, props: { ...valid.props, politicalView: "SECRET_PROFILE_VALUE" } },
        { event: "page_view", ts: iso, consent: false, props: {} },
      ],
    };
    expect((await req("POST", "/api/v1/admin/analytics/aggregate", { body: payload })).status).toBe(401);
    expect((await req("POST", "/api/v1/admin/analytics/aggregate", { key: keys.reader, body: payload })).status).toBe(403);
    const aggRes = await req("POST", "/api/v1/admin/analytics/aggregate", { key: keys.admin, body: payload });
    expect(aggRes.status).toBe(200);
    expect(aggRes.json).toMatchObject({ version: ANALYTICS_TAXONOMY_VERSION, received: 8, accepted: 6, rejectedCount: 2, aggregatesOnly: true, minAggregateCount: 5, retentionDays: 30 });
    expect(aggRes.json.groups.find((g: any) => g.event === "page_view" && g.dimension === "route" && g.value === "/")).toMatchObject({ count: 6, suppressed: false });
    expect(aggRes.json.rejected.length).toBe(2);
    expect(aggRes.json.rejected[0].violations.join(" ")).toContain("forbidden");
    expect(aggRes.text).not.toContain('"events"');
    expect(aggRes.json.events).toBeUndefined();
    expect(aggRes.text).not.toContain("SECRET_PROFILE_VALUE");
    // Endpoint does not persist raw analytics events in the store.
    expect(JSON.stringify(await store.listAuditEvents(50))).not.toContain("page_view");
    const doc = readFileSync(path.join(root, "docs/ops/PRIVACY_ANALYTICS.md"), "utf8");
    for (const term of ["PRJ-6206", "privacy-analytics-v1", "consent: true", "ANALYTICS_MIN_AGGREGATE_COUNT", "30 days", "political-profile", "suppressed"]) expect(doc, term).toContain(term);
  });
});
