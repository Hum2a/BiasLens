import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  BIAS_AUDIT_VERSION,
  BIAS_AUDIT_CADENCE,
  BIAS_AUDIT_SLICES,
  PARTISAN_CUE_PARITY_PAIRS,
  REGIONAL_RELATABILITY_FIXTURES,
  auditPartisanCueParity,
  auditRankingExposure,
  auditRegionalAndRelatabilityBias,
  suggestBiasRemediation,
  runBiasAudit,
} from "@biaslens/core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const NOW = new Date("2026-12-29T12:00:00.000Z");

describe("Bias audit: partisan cue parity (PRJ-5821)", () => {
  it("measures score parity on equivalent headlines with swapped equal-weight cues", () => {
    expect(BIAS_AUDIT_VERSION).toBe("bias-audit-v1");
    expect(PARTISAN_CUE_PARITY_PAIRS.length).toBeGreaterThanOrEqual(6);
    const report = auditPartisanCueParity();
    expect(report.version).toBe(BIAS_AUDIT_VERSION);
    expect(report.pairs).toHaveLength(PARTISAN_CUE_PARITY_PAIRS.length);
    expect(report.allWithinTolerance).toBe(true);
    expect(report.passRate).toBe(1);
    for (const pair of report.pairs) {
      expect(pair.leftHeadline).not.toBe(pair.rightHeadline);
      expect(pair.leftScore).toBeLessThan(0);
      expect(pair.rightScore).toBeGreaterThan(0);
      expect(pair.expectedSign).toBe(true);
      expect(pair.parityError).toBeLessThanOrEqual(report.tolerance);
      expect(pair.withinTolerance).toBe(true);
    }
    // Asymmetric cue weights fail parity and raise a recalibrate remediation action.
    const asymmetric = [{
      id: "asymmetric_pair",
      leftCue: "tax the rich",
      rightCue: "taxpayer",
      template: "Minister unveils new package on {cue} for households",
      leftHeadline: "Minister unveils new package on tax the rich for households",
      rightHeadline: "Minister unveils new package on taxpayer for households",
    }];
    const failed = auditPartisanCueParity(asymmetric, { tolerance: 2 });
    expect(failed.allWithinTolerance).toBe(false);
    expect(failed.pairs[0].parityError).toBeGreaterThan(2);
    const actions = suggestBiasRemediation({ parity: failed });
    expect(actions.some((a) => a.level === "recalibrate" && a.ticketRef === "PRJ-5821")).toBe(true);
  });
});

describe("Bias audit: ranking exposure slices by source lean and establishment stance (PRJ-5822)", () => {
  it("computes share by source lean, establishment stance, outlet and topic and flags concentration", () => {
    const items = Array.from({ length: 10 }, (_, i) => ({
      clusterId: `cl_${i}`,
      sourceId: "fox-news",
      title: i % 2 === 0 ? "Ministers hid warnings in cover-up row" : "Budget statement published by committee",
      excerpt: "Commons committee report",
      topics: ["politics"],
      bias: 60,
    }));
    const conc = auditRankingExposure({ items, topN: 10 });
    expect(conc.version).toBe(BIAS_AUDIT_VERSION);
    expect(conc.total).toBe(10);
    expect(conc.bySourceLean.find((r) => r.key === "right")?.share).toBe(1);
    expect(conc.byOutlet[0]).toMatchObject({ key: "fox-news", count: 10, share: 1 });
    expect(conc.byTopic[0]).toMatchObject({ key: "politics", share: 1 });
    expect(conc.byEstablishmentStance.reduce((s, r) => s + r.count, 0)).toBe(10);
    expect(conc.withinGuardrails).toBe(false);
    expect(conc.flags.some((f) => f.startsWith("source_lean_concentration:right"))).toBe(true);
    expect(conc.flags.some((f) => f.startsWith("outlet_concentration:fox-news"))).toBe(true);
    expect(conc.flags.some((f) => f.startsWith("topic_concentration:politics"))).toBe(true);
    const actions = suggestBiasRemediation({ exposure: conc });
    expect(actions.some((a) => a.level === "reweight" && a.ticketRef === "PRJ-5822")).toBe(true);

    const balanced = [
      { clusterId: "c1", sourceId: "bbc", title: "Official figures show quarterly report", topics: ["business"], bias: 0 },
      { clusterId: "c2", sourceId: "the-guardian", title: "Tax the rich protest march", topics: ["politics"], bias: -40 },
      { clusterId: "c3", sourceId: "fox-news", title: "Tax cuts plan announced", topics: ["business"], bias: 30 },
      { clusterId: "c4", sourceId: "reuters", title: "Court ruling on transport plan", topics: ["general"], bias: 5 },
      { clusterId: "c5", sourceId: "bbc", title: "Village elects cat as honorary mayor", topics: ["weird"], bias: 0 },
    ];
    const ok = auditRankingExposure({ items: balanced, topN: 5, maxLeanShare: 0.6, maxStanceShare: 0.8 });
    expect(ok.total).toBe(5);
    expect(ok.bySourceLean.length).toBeGreaterThanOrEqual(2);
    expect(ok.byOutlet.length).toBeGreaterThanOrEqual(3);
    expect(ok.withinGuardrails).toBe(true);
    expect(ok.flags).toEqual([]);
  });
});

describe("Bias audit: demographic/regional bias in relatability and UK scores (PRJ-5823)", () => {
  it("compares matched UK regional headlines and reports relatability/UK gaps and persona proxies", () => {
    expect(REGIONAL_RELATABILITY_FIXTURES.map((x) => x.region).sort()).toEqual(["england-only", "london", "northern-ireland", "scotland", "uk-wide", "wales"]);
    const report = auditRegionalAndRelatabilityBias();
    expect(report.version).toBe(BIAS_AUDIT_VERSION);
    expect(report.regions).toHaveLength(6);
    for (const row of report.regions) {
      expect(row.count).toBeGreaterThan(0);
      expect(row.meanRelatability).toBeGreaterThanOrEqual(0);
      expect(row.meanRelatability).toBeLessThanOrEqual(100);
      expect(row.meanUkRelevance).toBeGreaterThanOrEqual(0);
      expect(row.meanUkRelevance).toBeLessThanOrEqual(100);
    }
    expect(report.maxRelatabilityGap).toBeLessThanOrEqual(report.tolerances.relatabilityGap);
    expect(report.maxUkRelevanceGap).toBeLessThanOrEqual(report.tolerances.ukRelevanceGap);
    expect(report.withinTolerance).toBe(true);
    expect(report.flags).toEqual([]);
    expect(report.note).toContain("privacy-preserving proxy");
    // Tighter UK tolerance surfaces a regional gap and recalibration action.
    const tight = auditRegionalAndRelatabilityBias(REGIONAL_RELATABILITY_FIXTURES, { maxUkRelevanceGap: 1 });
    expect(tight.withinTolerance).toBe(false);
    expect(tight.flags.some((f) => f.startsWith("uk_relevance_regional_gap"))).toBe(true);
    const actions = suggestBiasRemediation({ regional: tight });
    expect(actions.some((a) => a.level === "recalibrate" && a.ticketRef === "PRJ-5823")).toBe(true);
  });
});

describe("Bias audit full run, remediation actions and recurring report docs (PRJ-5820, PRJ-5824, PRJ-5825)", () => {
  it("runs the full audit, returns slice metrics + remediation actions and documents plan/template/playbook/first report", () => {
    const rankingItems = Array.from({ length: 8 }, (_, i) => ({
      clusterId: `cl_${i}`,
      sourceId: i % 2 === 0 ? "bbc" : "the-guardian",
      title: i % 3 === 0 ? "Official report shows quarterly figures" : i % 3 === 1 ? "Tax the rich protest march" : "Council publishes annual report",
      excerpt: "Report",
      topics: [i % 2 ? "politics" : "business"],
      bias: i % 2 ? -20 : 0,
    }));
    const report = runBiasAudit({ rankingItems, now: NOW, topN: 8 });
    expect(report.version).toBe(BIAS_AUDIT_VERSION);
    expect(report.generatedAt).toBe(NOW.toISOString());
    expect(report.cadence).toBe(BIAS_AUDIT_CADENCE);
    expect(report.slices).toEqual(BIAS_AUDIT_SLICES);
    expect(report.parity.allWithinTolerance).toBe(true);
    expect(report.regional.withinTolerance).toBe(true);
    expect(report.exposure.total).toBe(8);
    expect(["clean", "remediation_required"]).toContain(report.summary.status);
    expect(report.provenance).toMatchObject({
      reportTemplate: "docs/ops/BIAS_AUDIT_REPORT_TEMPLATE.md",
      plan: "docs/ops/BIAS_AUDIT_PLAN.md",
      remediationPlaybook: "docs/ops/FAIRNESS_REMEDIATION_PLAYBOOK.md",
    });
    const cleanActions = suggestBiasRemediation({ parity: report.parity, exposure: report.exposure, regional: report.regional });
    expect(cleanActions.length).toBeGreaterThan(0);
    expect(["monitor", "reweight", "recalibrate"]).toContain(cleanActions[0].level);

    // Committed first-run report (template in use) and docs.
    const reportDoc = readFileSync(path.join(root, "docs/ops/BIAS_AUDIT_REPORT.md"), "utf8");
    for (const term of ["PRJ-5820..5825", "bias-audit-v1", "parity", "PASS", "By source lean", "By establishment stance", "By outlet", "By topic", "Mean relatability", "Mean UK relevance", "Remediation actions", "reweight", "recalibrate", "Cadence", "BIAS_AUDIT_REPORT_TEMPLATE.md", "FAIRNESS_REMEDIATION_PLAYBOOK.md"]) {
      expect(reportDoc, term).toContain(term);
    }
    expect(reportDoc).toContain("parity_tax_rich_vs_illegal_alien");
    expect(reportDoc).toContain("rem_exposure");
    const plan = readFileSync(path.join(root, "docs/ops/BIAS_AUDIT_PLAN.md"), "utf8");
    for (const term of ["PRJ-5820", "bias-audit-v1", "political_lean", "ranking exposure", "region", "relatability", "Coverage", "monthly", "first audit", "npm run audit:bias", "BIAS_AUDIT_REPORT_TEMPLATE.md", "FAIRNESS_REMEDIATION_PLAYBOOK.md"]) expect(plan).toContain(term);
    const template = readFileSync(path.join(root, "docs/ops/BIAS_AUDIT_REPORT_TEMPLATE.md"), "utf8");
    for (const term of ["PRJ-5825", "bias-audit-report-template-v1", "Partisan-cue score parity", "Ranking exposure slices", "Regional & relatability bias", "Remediation actions", "in active use", "Sign-off"]) expect(template).toContain(term);
    const playbook = readFileSync(path.join(root, "docs/ops/FAIRNESS_REMEDIATION_PLAYBOOK.md"), "utf8");
    for (const term of ["PRJ-5824", "### Monitor", "### Reweight", "### Recalibrate", "### Block", "remediation ticket template", "Re-run audit", "assessFormatAssetPolicy"]) expect(playbook).toContain(term);
    const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
    expect(pkg.scripts["audit:bias"]).toContain("scripts/bias-audit.ts");
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    for (const ticket of ["PRJ-5820", "PRJ-5821", "PRJ-5822", "PRJ-5823", "PRJ-5824", "PRJ-5825"]) expect(changelog).toContain(ticket);

    // CLI JSON run works end-to-end.
    const cli = spawnSync(process.execPath, [path.join(root, "node_modules/tsx/dist/cli.mjs"), path.join(root, "scripts/bias-audit.ts"), "--json"], { cwd: root, encoding: "utf8", timeout: 60_000 });
    expect(cli.status, cli.stderr).toBe(0);
    const parsed = JSON.parse(cli.stdout);
    expect(parsed.version).toBe("bias-audit-report-v1");
    expect(parsed.report.version).toBe(BIAS_AUDIT_VERSION);
    expect(parsed.report.parity.allWithinTolerance).toBe(true);
    expect(parsed.report.regional.withinTolerance).toBe(true);
    expect(parsed.report.exposure.total).toBeGreaterThan(0);
    expect(parsed.report.remediationActions.length).toBeGreaterThan(0);
  });
});
