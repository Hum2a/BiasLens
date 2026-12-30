import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  OBSERVABILITY_ALERTS_VERSION,
  resolveAlertPolicy,
  evaluateOperationalAlerts,
  FRAUD_CONTROLS_VERSION,
  FREE_TIER_CAPS,
  evaluateFraudAlerts,
  buildChargebackEvidence,
  assessAgentAbuse,
  resolveAbusePolicy,
} from "@biaslens/shared";
import { createSandbox } from "../src/sandbox";
import { makeApiKeyRecord } from "../src/auth";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const NOW = new Date("2026-12-29T12:00:00.000Z");

describe("Operational alerts: freshness, ranking and moderation (PRJ-6212)", () => {
  it("raises outage/stale/ranking/moderation alerts with <=10 min on-call window and stale banner", () => {
    expect(OBSERVABILITY_ALERTS_VERSION).toBe("observability-alerts-v1");
    const policy = resolveAlertPolicy({});
    expect(policy).toMatchObject({ onCallMinutes: 10, staleFeedMinutes: 780, rankingP95WarnMs: 500, target: "on_call", staleBannerMinutes: 30 });
    const res = evaluateOperationalAlerts({
      now: NOW,
      feeds: [
        { feedId: "feed-down", sourceId: "bbc-news", status: "down", lastSuccessAt: "2026-12-29T10:00:00.000Z", consecutiveFailures: 6 },
        { feedId: "feed-stale", sourceId: "the-guardian", status: "stale", lastSuccessAt: "2026-12-29T10:30:00.000Z" },
        { feedId: "feed-ok", sourceId: "gdelt", status: "ok", lastSuccessAt: "2026-12-29T11:55:00.000Z" },
      ],
      rankingP95Ms: 650,
      moderationOverdueCount: 2,
    });
    expect(res.version).toBe(OBSERVABILITY_ALERTS_VERSION);
    const outage = res.alerts.find((a) => a.type === "feed_outage")!;
    expect(outage).toMatchObject({ severity: "critical", target: "on_call", staleBanner: true });
    expect(outage.sourceIds).toEqual(["bbc-news"]);
    expect(res.alerts.find((a) => a.type === "freshness_stale")).toMatchObject({ severity: "warning", staleBanner: true });
    expect(res.alerts.find((a) => a.type === "ranking_latency")).toMatchObject({ severity: "warning" });
    expect(res.alerts.find((a) => a.type === "moderation_overdue")).toMatchObject({ severity: "warning" });
    expect(Date.parse(outage.notifyBy) - NOW.getTime()).toBeLessThanOrEqual(10 * 60_000);
    expect(Date.parse(outage.notifyBy)).toBeGreaterThan(NOW.getTime());
    expect(res.summary).toMatchObject({ critical: 1, staleBannerActive: true, onCallNotifyBy: outreach(res) });
    expect(res.delivery).toMatchObject({ target: "on_call", withinMinutes: 10 });
    expect(res.delivery.channels).toContain("status_banner");

    const none = evaluateOperationalAlerts({ now: NOW, feeds: [{ feedId: "ok", status: "ok", lastSuccessAt: NOW.toISOString() }] });
    expect(none.alerts).toEqual([]);
    expect(none.summary.staleBannerActive).toBe(false);
    // Higher ranking latency escalates critical.
    const criticalRank = evaluateOperationalAlerts({ now: NOW, rankingP95Ms: 1200 });
    expect(criticalRank.alerts[0].severity).toBe("critical");
  });

  it("runs the outage drill CLI/report and exposes admin alerts endpoint", async () => {
    const cli = spawnSync(process.execPath, [path.join(root, "node_modules/tsx/dist/cli.mjs"), path.join(root, "scripts/alert-drill.ts"), "--json"], { cwd: root, encoding: "utf8", timeout: 60_000 });
    expect(cli.status, cli.stderr).toBe(0);
    const parsed = JSON.parse(cli.stdout);
    expect(parsed.passed).toBe(true);
    expect(parsed.simulatedOutage.outageAlerts).toBeGreaterThanOrEqual(1);
    expect(parsed.onCall.notifyWithin10).toBe(true);
    expect(parsed.staleBanner).toMatchObject({ active: true, degradationBanner: true });
    const report = readFileSync(path.join(root, "docs/ops/ALERT_DRILL_REPORT.md"), "utf8");
    for (const term of ["PRJ-6212", "PASS", "Simulated feed outage", "On-call receive window", "Stale banner shown", "observability-alerts-v1"]) expect(report).toContain(term);

    const sandbox = await createSandbox();
    expect((await sandbox.req("GET", "/api/v1/admin/alerts")).status).toBe(401);
    expect((await sandbox.req("GET", "/api/v1/admin/alerts", { key: sandbox.keys.reader })).status).toBe(403);
    const alerts = await sandbox.req("GET", "/api/v1/admin/alerts?rankingP95Ms=700&moderationOverdueCount=1", { key: sandbox.keys.admin });
    expect(alerts.status).toBe(200);
    expect(alerts.json.version).toBe(OBSERVABILITY_ALERTS_VERSION);
    expect(alerts.json.alerts.some((a: any) => a.type === "ranking_latency")).toBe(true);
    expect(alerts.json.alerts.some((a: any) => a.type === "moderation_overdue")).toBe(true);
    expect(alerts.json.delivery.withinMinutes).toBe(10);
    const doc = readFileSync(path.join(root, "docs/ops/OBSERVABILITY_ALERTS.md"), "utf8");
    for (const term of ["PRJ-6212", "observability-alerts-v1", "feed_outage", "freshness_stale", "ranking_latency", "moderation_overdue", "10", "stale banner", "GET /api/v1/admin/alerts", "alerts:drill"]) expect(doc).toContain(term);
  });
});
function outreach(res: ReturnType<typeof evaluateOperationalAlerts>) { return res.summary.onCallNotifyBy; }

describe("Free-tier abuse caps, fraud alerts and chargeback controls (PRJ-6223)", () => {
  it("caps/throttles abuse and evaluates key burst, hoarding, usage spike and chargeback alerts", () => {
    expect(FRAUD_CONTROLS_VERSION).toBe("free-tier-fraud-v1");
    expect(FREE_TIER_CAPS).toMatchObject({ pickPerDay: 200, claimPerDay: 50, handoffPerDay: 50, feedbackPerHour: 30, maxActiveClaims: 10, maxActiveKeysPerAgent: 3 });
    const abuse = assessAgentAbuse({
      agent: "abuser",
      claims: Array.from({ length: 8 }, (_, i) => ({ claimId: `c${i}`, agent: "abuser", status: i === 0 ? "converted" : "expired", createdAt: "2026-12-29T11:00:00.000Z" })),
      feedback: Array.from({ length: 9 }, () => ({ agent: "abuser", createdAt: "2026-12-29T11:50:00.000Z" })),
      now: NOW,
      policy: resolveAbusePolicy({}),
    });
    expect(abuse.flags.map((f) => f.type).sort()).toEqual(["claim_hoarding", "feedback_spam"]);
    expect(abuse.throttle.active).toBe(true);
    expect(abuse.throttle.cooldownSeconds).toBe(60);
    expect(abuse.throttle.maxActiveClaims).toBe(2);

    const fraud = evaluateFraudAlerts({
      now: NOW,
      agents: [{
        agent: "abuser",
        claims: Array.from({ length: 8 }, (_, i) => ({ claimId: `c${i}`, agent: "abuser", status: i === 0 ? "converted" : "expired", createdAt: "2026-12-29T11:00:00.000Z" })),
        feedback: Array.from({ length: 9 }, () => ({ agent: "abuser", createdAt: "2026-12-29T11:50:00.000Z" })),
        activeKeyCount: 4,
        keysCreatedLast24h: 4,
        usageSpikeRatio: 2.5,
        chargebackFlag: { transactionRef: "tx_123", reason: "card dispute" },
      }],
    });
    expect(fraud.version).toBe(FRAUD_CONTROLS_VERSION);
    const codes = fraud.alerts.map((a) => a.code);
    expect(codes).toEqual(expect.arrayContaining(["claim_hoarding", "feedback_spam", "key_burst", "usage_spike", "chargeback_risk"]));
    expect(fraud.alerts.find((a) => a.code === "key_burst")).toMatchObject({ severity: "high", agent: "abuser" });
    expect(fraud.alerts.find((a) => a.code === "usage_spike")).toMatchObject({ severity: "warning" });
    expect(fraud.alerts.find((a) => a.code === "chargeback_risk")).toMatchObject({ severity: "high" });
    expect(fraud.summary.agentsFlagged).toBe(1);
    expect(fraud.summary.total).toBe(codes.length);
    expect(fraud.alerts.every((a) => a.recommendedAction.length > 5)).toBe(true);

    const incomplete = buildChargebackEvidence({ accountId: "acc", transactionRef: "tx", now: NOW, termsVersion: "v1", usageSummary: "usage", apiKeyInventory: "keys", auditTrail: null, deliveryProof: "delivered", communicationLog: "emails" });
    expect(incomplete.complete).toBe(false);
    expect(incomplete.missing).toEqual(["auditTrail"]);
    expect(incomplete.processDoc).toBe("docs/ops/FREE_TIER_ABUSE_FRAUD_CHARGEBACK.md");
    const complete = buildChargebackEvidence({ accountId: "acc", transactionRef: "tx", now: NOW, termsVersion: "v1", usageSummary: "usage", apiKeyInventory: "keys", auditTrail: "audit", deliveryProof: "delivered", communicationLog: "emails" });
    expect(complete).toMatchObject({ complete: true, missing: [], processDocumented: true });
    expect(complete.checklist.length).toBeGreaterThanOrEqual(5);
  });

  it("exposes live admin fraud alerts, key burst detection and chargeback evidence API; documents process", async () => {
    const sandbox = await createSandbox();
    // Add extra active keys for meme-agent to trigger key_burst (cap 3 active keys).
    for (const block of ["kb01", "kb02", "kb03"]) {
      const rec = await makeApiKeyRecord({ agent: "meme-agent", scopes: ["stories:read"], key: `bl_live_${block}_fraud_secret_01` });
      await sandbox.store.saveApiKey({ ...rec.record, createdAt: "2026-12-29T10:00:00.000Z" });
    }
    expect((await sandbox.req("GET", "/api/v1/admin/fraud/alerts")).status).toBe(401);
    expect((await sandbox.req("GET", "/api/v1/admin/fraud/alerts", { key: sandbox.keys.reader })).status).toBe(403);
    const alerts = await sandbox.req("GET", "/api/v1/admin/fraud/alerts", { key: sandbox.keys.admin });
    expect(alerts.status).toBe(200);
    expect(alerts.json.version).toBe(FRAUD_CONTROLS_VERSION);
    expect(alerts.json.caps.maxActiveKeysPerAgent).toBe(3);
    expect(alerts.json.alerts.some((a: any) => a.code === "key_burst" && a.agent === "meme-agent")).toBe(true);

    const bad = await sandbox.req("POST", "/api/v1/admin/fraud/chargeback-evidence", { key: sandbox.keys.admin, body: { accountId: "meme-agent" } });
    expect(bad.status).toBe(400);
    const missingAudit = await sandbox.req("POST", "/api/v1/admin/fraud/chargeback-evidence", { key: sandbox.keys.admin, body: { accountId: "meme-agent", transactionRef: "tx_abc", communicationLog: "support email thread" } });
    expect(missingAudit.status).toBe(200);
    expect(missingAudit.json.evidence.complete).toBe(false);
    expect(missingAudit.json.evidence.missing).toContain("auditTrail");
    await sandbox.store.addAuditEvent({ ts: "2026-12-29T11:00:00.000Z", actor: "meme-agent", action: "claim.create", targetType: "story", targetId: "st_test", meta: {} });
    const evidence = await sandbox.req("POST", "/api/v1/admin/fraud/chargeback-evidence", { key: sandbox.keys.admin, body: { accountId: "meme-agent", transactionRef: "tx_abc", communicationLog: "support email thread" } });
    expect(evidence.status).toBe(200);
    expect(evidence.json.evidence).toMatchObject({ complete: true, missing: [], processDocumented: true, accountId: "meme-agent", transactionRef: "tx_abc" });
    expect(evidence.json.evidence.items.apiKeyInventory).toContain("bl_live_");

    const doc = readFileSync(path.join(root, "docs/ops/FREE_TIER_ABUSE_FRAUD_CHARGEBACK.md"), "utf8");
    for (const term of ["PRJ-6223", "free-tier-fraud-v1", "FREE_TIER_CAPS", "key_burst", "chargeback_risk", "GET /api/v1/admin/fraud/alerts", "POST /api/v1/admin/fraud/chargeback-evidence", "Terms of Service", "chargeback evidence", "missing[]", "$0"]) expect(doc.toLowerCase()).toContain(term.toLowerCase());
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    for (const ticket of ["PRJ-6212", "PRJ-6223"]) expect(changelog).toContain(ticket);
    const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
    expect(pkg.scripts["alerts:drill"]).toContain("scripts/alert-drill.ts");
  });
});
