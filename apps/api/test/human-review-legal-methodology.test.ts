import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  DUAL_REVIEW_VERSION,
  DUAL_REVIEW_POLICY,
  resolveDualReviewPolicy,
  requiresDualReview,
  createDualReviewRecord,
  buildReviewerView,
  submitReviewDecision,
  adjudicateReview,
  LEGAL_ESCALATION_VERSION,
  LEGAL_RELEASE_CRITERIA,
  detectLegalRisk,
  applyLegalRankingHold,
  decideLegalHold,
  METHODOLOGY_VERSION,
  buildMethodologyTransparency,
  PUBLISHED_LABEL_TYPES,
  VERDICT_CATEGORIES,
  TOPIC_DEFINITIONS,
} from "@biaslens/shared";
import { createSandbox, SANDBOX_NOW_ISO } from "../src/sandbox";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const NOW = new Date(SANDBOX_NOW_ISO);

describe("Dual review and adjudication for high-impact disputes (PRJ-5721)", () => {
  it("enforces dual independent blind review, evidence requirements and adjudication outcome/dissent", () => {
    expect(DUAL_REVIEW_VERSION).toBe("dual-review-v1");
    expect(DUAL_REVIEW_POLICY).toMatchObject({ requiredReviewers: 2, blindSecondReview: true, adjudicatorRequiredOnDisagreement: true, defaultViralityThreshold: 60, highImpactVerdicts: ["false", "disputed"] });
    expect(resolveDualReviewPolicy({})).toMatchObject({ enabled: true, viralityThreshold: 60, requiredReviewers: 2, blindSecondReview: true });
    expect(resolveDualReviewPolicy({ DUAL_REVIEW_ENABLED: "false", DUAL_REVIEW_VIRALITY_THRESHOLD: "90" })).toMatchObject({ enabled: false, viralityThreshold: 90 });
    expect(requiresDualReview({ verdict: "false", viralityScore: 60 })).toBe(true);
    expect(requiresDualReview({ verdict: "disputed", viralityScore: 80 })).toBe(true);
    expect(requiresDualReview({ verdict: "false", viralityScore: 59 })).toBe(false);
    expect(requiresDualReview({ verdict: "supported", viralityScore: 95 })).toBe(false);
    expect(requiresDualReview({ verdict: "false", viralityScore: 95 }, resolveDualReviewPolicy({ DUAL_REVIEW_ENABLED: "false" }))).toBe(false);

    const notRequired = createDualReviewRecord({ caseId: "case_low", storyId: "st_low", originalVerdict: "false", viralityScore: 30, now: NOW });
    expect(notRequired).toMatchObject({ status: "not_required", requiredReviewers: 2, blind: true, decisions: [], history: [{ event: "dual_review_not_required" }] });
    expect(submitReviewDecision(notRequired, { reviewerId: "r1", verdict: "confirm", rationale: "x", evidenceIds: ["ev1"], now: NOW }).ok).toBe(false);

    let rec = createDualReviewRecord({ caseId: "case_high", storyId: "st_high", clusterId: "cl_high", originalVerdict: "false", viralityScore: 82, now: NOW });
    expect(rec).toMatchObject({ version: DUAL_REVIEW_VERSION, status: "awaiting_reviewers", blind: true, requiredReviewers: 2, decisions: [], finalVerdict: null, adjudication: null });
    expect(rec.reviewId).toMatch(/^rev_[a-z0-9]{16}$/);
    expect(rec.history[0]).toMatchObject({ event: "dual_review_created", actor: "system" });
    expect(rec.provenance.policy.blindSecondReview).toBe(true);

    // Missing evidence/rationale rejected.
    const noEvidence = submitReviewDecision(rec, { reviewerId: "reviewer-1", verdict: "confirm", rationale: "Looks right", evidenceIds: [], now: NOW });
    expect(noEvidence).toMatchObject({ ok: false, error: "evidence_required" });
    expect(submitReviewDecision(rec, { reviewerId: "reviewer-1", verdict: "confirm", rationale: " ", evidenceIds: ["ev1"], now: NOW })).toMatchObject({ ok: false, error: "rationale_required" });
    // First review accepted.
    const first = submitReviewDecision(rec, { reviewerId: "reviewer-1", verdict: "confirm", rationale: "Primary source supports verdict", evidenceIds: ["ev1", "ev1", "ev2"], now: NOW });
    expect(first.ok).toBe(true);
    rec = first.record;
    expect(rec).toMatchObject({ status: "awaiting_second_review", decisions: [{ reviewerId: "reviewer-1", verdict: "confirm", rationale: "Primary source supports verdict", evidenceIds: ["ev1", "ev2"], at: NOW.toISOString() }] });
    // Blinding: second reviewer view hides first decision; first reviewer sees own only.
    const secondView = buildReviewerView(rec, "reviewer-2");
    expect(secondView).toMatchObject({ status: "awaiting_second_review", blind: true, yourDecision: null, otherDecisions: [], otherDecisionsHiddenByBlinding: true, canSubmit: true });
    const firstView = buildReviewerView(rec, "reviewer-1");
    expect(firstView.yourDecision?.reviewerId).toBe("reviewer-1");
    expect(firstView.canSubmit).toBe(false);
    // Same reviewer cannot review twice / act as independent second.
    expect(submitReviewDecision(rec, { reviewerId: "reviewer-1", verdict: "overturn", rationale: "x", evidenceIds: ["ev3"], now: NOW })).toMatchObject({ ok: false, error: "duplicate_reviewer_not_independent" });
    // Second reviewer disagrees -> adjudication required, decisions revealed.
    const second = submitReviewDecision(rec, { reviewerId: "reviewer-2", verdict: "overturn", rationale: "Evidence contradicts", evidenceIds: ["ev3"], now: new Date(NOW.getTime() + 1000) });
    expect(second.ok).toBe(true);
    rec = second.record;
    expect(rec.status).toBe("awaiting_adjudication");
    expect(rec.history.map((h) => h.event)).toEqual(["dual_review_created", "review_decision_submitted", "review_decision_submitted", "dual_review_disagreement"]);
    expect(buildReviewerView(rec, "reviewer-2").otherDecisions.map((d) => d.reviewerId)).toEqual(["reviewer-1"]);
    expect(buildReviewerView(rec, "reviewer-2").otherDecisionsHiddenByBlinding).toBe(false);
    expect(submitReviewDecision(rec, { reviewerId: "reviewer-3", verdict: "confirm", rationale: "x", evidenceIds: ["ev4"], now: NOW })).toMatchObject({ ok: false, error: "review_phase_closed" });
    // Adjudicator must be independent and provide evidence/rationale.
    expect(adjudicateReview(rec, { adjudicatorId: "reviewer-1", finalVerdict: "confirm", rationale: "x", evidenceIds: ["ev5"], now: NOW })).toMatchObject({ ok: false, error: "adjudicator_must_be_independent" });
    expect(adjudicateReview(rec, { adjudicatorId: "adj-1", finalVerdict: "confirm", rationale: " ", evidenceIds: ["ev5"], now: NOW })).toMatchObject({ ok: false, error: "rationale_required" });
    expect(adjudicateReview(rec, { adjudicatorId: "adj-1", finalVerdict: "confirm", rationale: "Weight of evidence", evidenceIds: [], now: NOW })).toMatchObject({ ok: false, error: "evidence_required" });
    const adj = adjudicateReview(rec, { adjudicatorId: "adj-1", finalVerdict: "confirm", rationale: "Weight of evidence supports original verdict", evidenceIds: ["ev5"], now: new Date(NOW.getTime() + 2000) });
    expect(adj.ok).toBe(true);
    rec = adj.record;
    expect(rec).toMatchObject({ status: "resolved", finalVerdict: "confirm", adjudication: { adjudicatorId: "adj-1", finalVerdict: "confirm", outcome: "upheld", rationale: "Weight of evidence supports original verdict", evidenceIds: ["ev5"], dissentReviewerIds: ["reviewer-2"], at: new Date(NOW.getTime() + 2000).toISOString() } });
    expect(rec.history.at(-1)).toMatchObject({ event: "adjudication_recorded", actor: "adj-1" });
    expect(adjudicateReview(rec, { adjudicatorId: "adj-2", finalVerdict: "overturn", rationale: "x", evidenceIds: ["e"], now: NOW })).toMatchObject({ ok: false, error: "no_adjudication_pending" });

    // Agreement path resolves without adjudication.
    let agree = createDualReviewRecord({ caseId: "case_agree", storyId: "st_agree", originalVerdict: "disputed", viralityScore: 70, now: NOW });
    agree = submitReviewDecision(agree, { reviewerId: "ra", verdict: "overturn", rationale: "disputed is wrong", evidenceIds: ["e1"], now: NOW }).record;
    agree = submitReviewDecision(agree, { reviewerId: "rb", verdict: "overturn", rationale: "agreed overturn", evidenceIds: ["e2"], now: NOW }).record;
    expect(agree).toMatchObject({ status: "resolved", finalVerdict: "overturn", adjudication: null });
    expect(agree.history.at(-1)).toMatchObject({ event: "dual_review_agreed" });
  });
});

describe("Legal and defamation risk escalation (PRJ-5724)", () => {
  it("flags seeded legal-risk patterns, holds stories from ranking and audits release decisions", () => {
    expect(LEGAL_ESCALATION_VERSION).toBe("legal-escalation-v1");
    expect(LEGAL_RELEASE_CRITERIA.length).toBeGreaterThanOrEqual(5);
    const fixture = JSON.parse(readFileSync(path.join(root, "fixtures/evals/legal-risk-eval.json"), "utf8")) as { cases: { id: string; headline: string; excerpt: string; expectedRisk: boolean; expectedTypes: string[]; expectedRiskLevel: string; expectedHold: boolean }[] };
    for (const c of fixture.cases) {
      const a = detectLegalRisk({ storyId: `st_${c.id}`, clusterId: "cl_legal", headline: c.headline, excerpt: c.excerpt, now: NOW });
      expect(a.version).toBe(LEGAL_ESCALATION_VERSION);
      expect(a.riskDetected, c.id).toBe(c.expectedRisk);
      expect(a.riskLevel, c.id).toBe(c.expectedRiskLevel);
      expect(a.riskTypes, c.id).toEqual(expect.arrayContaining(c.expectedTypes));
      expect(a.requiresRankingHold, c.id).toBe(c.expectedHold);
      expect(a.temporaryHold, c.id).toBe(c.expectedHold);
      expect(a.requiresSeniorReview, c.id).toBe(c.expectedRisk);
      expect(a.provenance.inputHash).toMatch(/^[a-z0-9]{16}$/);
      if (c.expectedRisk) expect(a.reasons.length).toBeGreaterThan(0);
    }
    const high = detectLegalRisk({ storyId: "st_legal", clusterId: "cl_legal", headline: "Mayor Jane Doe accused of fraud", excerpt: "The mayor was charged with fraud.", now: NOW });
    expect(high).toMatchObject({ riskLevel: "high", riskDetected: true, requiresRankingHold: true, temporaryHold: true });
    expect(high.patterns[0]).toMatchObject({ type: "named_person_allegation", field: "headline" });
    expect(high.notes.join(" ")).toContain("provisional flags, not legal findings");
    const ranking = [{ id: "st_other", score: 55 }, { id: "st_legal", score: 95 }, { id: "st_third", score: 40 }];
    const held = applyLegalRankingHold({ assessment: high, rankingItems: ranking, now: NOW });
    expect(held).toMatchObject({ held: true, removedIds: ["st_legal"], rankingItems: [{ id: "st_other", score: 55 }, { id: "st_third", score: 40 }] });
    expect(held.hold).toMatchObject({ version: LEGAL_ESCALATION_VERSION, storyId: "st_legal", status: "held_pending_legal_review", createdAt: NOW.toISOString(), history: [{ event: "ranking_hold_applied", actor: "system" }] });
    expect(held.hold?.holdId).toMatch(/^legalhold_[a-z0-9]{16}$/);
    const medium = detectLegalRisk({ storyId: "st_med", headline: "Company threatens libel action", excerpt: "Defamation claim threatened.", now: NOW });
    expect(medium).toMatchObject({ riskLevel: "medium", requiresRankingHold: false, temporaryHold: false });
    expect(applyLegalRankingHold({ assessment: medium, rankingItems: ranking, now: NOW })).toMatchObject({ held: false, hold: null, removedIds: [], rankingItems: ranking });
    const none = detectLegalRisk({ storyId: "st_none", headline: "Council publishes annual budget", excerpt: "Spending plans set out.", now: NOW });
    expect(none).toMatchObject({ riskDetected: false, riskLevel: "none", riskTypes: [], requiresRankingHold: false });

    // Release decisions require reviewer + reason and are audit-logged.
    expect(decideLegalHold(held.hold!, { reviewer: " ", decision: "release", reason: "legal cleared", now: NOW })).toMatchObject({ ok: false, error: "reviewer_required", audit: null });
    expect(decideLegalHold(held.hold!, { reviewer: "legal-editor", decision: "release", reason: "ok", now: NOW })).toMatchObject({ ok: false, error: "reason_required", audit: null });
    const released = decideLegalHold(held.hold!, { reviewer: "legal-editor", decision: "release", reason: "Court order checked; allegation substantiated with primary documents.", now: NOW });
    expect(released.ok).toBe(true);
    expect(released.hold).toMatchObject({ status: "released", updatedAt: NOW.toISOString() });
    expect(released.hold.history.at(-1)).toMatchObject({ event: "legal_hold_decision", actor: "legal-editor", decision: "release", reason: "Court order checked; allegation substantiated with primary documents." });
    expect(released.audit).toMatchObject({ version: LEGAL_ESCALATION_VERSION, holdId: held.hold!.holdId, storyId: "st_legal", reviewer: "legal-editor", decision: "release", status: "released", reviewedAt: NOW.toISOString(), releaseCriteria: LEGAL_RELEASE_CRITERIA });
    expect(decideLegalHold(held.hold!, { reviewer: "legal-editor", decision: "maintain_hold", reason: "Need primary document review", now: NOW }).hold.status).toBe("held_pending_legal_review");
    expect(decideLegalHold(held.hold!, { reviewer: "legal-editor", decision: "redact", reason: "Redact identifying detail before release", now: NOW }).hold.status).toBe("released_with_redaction");
    expect(decideLegalHold(held.hold!, { reviewer: "legal-editor", decision: "escalate_counsel", reason: "Escalate to external counsel", now: NOW }).hold.status).toBe("held_pending_legal_review");
  });
});

describe("Public methodology & transparency page (PRJ-5725)", () => {
  it("covers every label type, matches eval baselines, exposes appeal route to review queue and API", async () => {
    expect(METHODOLOGY_VERSION).toBe("methodology-transparency-v1");
    const methodology = buildMethodologyTransparency(NOW);
    expect(methodology).toMatchObject({ version: METHODOLOGY_VERSION, generatedAt: NOW.toISOString(), title: "BiasLens methodology & transparency" });
    const ids = methodology.sections.labelTypes.map((l) => l.id);
    for (const id of ["bias_estimate", "bias_band", "verdict", "topic", "sentiment", "emotion", "cluster_lifecycle", "satire", "rumour_state", "fringe_claim", "prediction", "quote_verification", "correction", "source_reliability", "legal_hold", "meme_risk", "translation", "headline_style"]) expect(ids).toContain(id);
    expect(methodology.sections.labelTypes.find((l) => l.id === "verdict")?.values).toEqual([...VERDICT_CATEGORIES]);
    expect(methodology.sections.labelTypes.find((l) => l.id === "topic")?.values).toEqual(Object.keys(TOPIC_DEFINITIONS));
    expect(PUBLISHED_LABEL_TYPES.every((l) => l.description.length > 10 && l.sourceVersion.length > 0)).toBe(true);
    expect(methodology.sections.signals.length).toBeGreaterThanOrEqual(8);
    expect(methodology.sections.modelVersionHistory.length).toBeGreaterThanOrEqual(8);
    expect(methodology.sections.knownLimitations.length).toBeGreaterThanOrEqual(5);
    expect(methodology.sections.knownLimitations.join(" ")).toContain("not verdicts");

    // Accuracy stats match committed eval reports/baselines exactly.
    const evalBaseline = JSON.parse(readFileSync(path.join(root, "fixtures/evals/eval-baseline.json"), "utf8"));
    const summaryBaseline = JSON.parse(readFileSync(path.join(root, "fixtures/evals/summary-eval-baseline.json"), "utf8"));
    const clusterBaseline = JSON.parse(readFileSync(path.join(root, "fixtures/evals/cluster-gold-baseline.json"), "utf8"));
    for (const t of evalBaseline.tasks) {
      const stat = methodology.accuracyStats.find((s) => s.taskId === t.taskId && s.metric === t.metric)!;
      expect(stat).toMatchObject({ value: t.value, reportPath: "docs/ops/OFFLINE_EVAL_REPORT.md", datasetVersion: "gold-dataset-v1" });
    }
    for (const metric of ["faithfulness", "neutrality", "coverage", "readability"]) {
      const stat = methodology.accuracyStats.find((s) => s.taskId === "summarisation" && s.metric === metric)!;
      expect(stat).toMatchObject({ value: summaryBaseline.metrics[metric], reportPath: "docs/ops/SUMMARY_EVAL_REPORT.md", datasetVersion: "summary-eval-dataset-v1" });
    }
    expect(methodology.accuracyStats.find((s) => s.taskId === "cluster_quality" && s.metric === "pairwiseF1")?.value).toBe(clusterBaseline.pairwiseF1);
    expect(methodology.accuracyStats.find((s) => s.taskId === "cluster_quality" && s.metric === "bcubedF1")?.value).toBe(clusterBaseline.bcubedF1);
    expect(methodology.correctionAppealRoute).toMatchObject({ appealEndpoint: "POST /api/v1/outlet-appeals", reviewQueueEndpoint: "GET /api/v1/admin/outlet-appeals", reachesReviewQueue: true, slaHours: 120, verifiedContactRequired: true });
    expect(methodology.evalReports.map((r) => r.report)).toEqual(["docs/ops/OFFLINE_EVAL_REPORT.md", "docs/ops/SUMMARY_EVAL_REPORT.md", "docs/ops/CLUSTER_QUALITY_REPORT.md"]);
    expect(methodology.provenance.sources).toContain("fixtures/evals/eval-baseline.json");

    const sandbox = await createSandbox({ now: () => NOW });
    const apiMethodology = await sandbox.req("GET", "/api/v1/methodology");
    expect(apiMethodology.status).toBe(200);
    expect(apiMethodology.json).toMatchObject({ version: METHODOLOGY_VERSION, endpoint: "GET /api/v1/methodology", correctionAppealRoute: { reachesReviewQueue: true } });
    expect(apiMethodology.json.accuracyStats.length).toBe(methodology.accuracyStats.length);
    const policy = await sandbox.req("GET", "/api/v1/review/policy");
    expect(policy.status).toBe(200);
    expect(policy.json).toMatchObject({ version: "human-review-policy-v1", dualReview: { version: DUAL_REVIEW_VERSION, requiredReviewers: 2, blindSecondReview: true }, legalEscalation: { version: LEGAL_ESCALATION_VERSION, temporaryRankingHold: true } });
    expect(policy.json.legalEscalation.releaseCriteria.length).toBeGreaterThanOrEqual(5);

    // Appeal route reaches the review queue.
    const cluster = sandbox.pipeline.clusters[0];
    const appealRes = await sandbox.req("POST", "/api/v1/outlet-appeals", { body: { sourceId: "bbc-news", contactEmail: "editor@bbc.co.uk", type: "label", clusterId: cluster.id, statement: "We dispute this bias label and request review.", evidenceUrls: ["https://www.bbc.co.uk/editorialguidelines/"] } });
    expect(appealRes.status).toBe(201);
    const appealId = appealRes.json.appeal.appealId;
    const queue = await sandbox.req("GET", "/api/v1/admin/outlet-appeals", { key: sandbox.keys.admin });
    expect(queue.status).toBe(200);
    expect(JSON.stringify(queue.json)).toContain(appealId);
    expect((await sandbox.req("GET", "/api/v1/admin/outlet-appeals", { key: sandbox.keys.agent })).status).toBe(403);

    const doc = readFileSync(path.join(root, "docs/ops/HUMAN_REVIEW_LEGAL_METHODOLOGY.md"), "utf8");
    for (const term of ["PRJ-5721", "PRJ-5724", "PRJ-5725", "dual-review-v1", "legal-escalation-v1", "methodology-transparency-v1", "GET /api/v1/review/policy", "GET /api/v1/methodology", "resolveDualReviewPolicy", "requiresDualReview", "createDualReviewRecord", "buildReviewerView", "submitReviewDecision", "adjudicateReview", "detectLegalRisk", "applyLegalRankingHold", "decideLegalHold", "LEGAL_RELEASE_CRITERIA", "buildMethodologyTransparency", "PUBLISHED_LABEL_TYPES", "POST /api/v1/outlet-appeals", "GET /api/v1/admin/outlet-appeals", "Limitations"]) expect(doc).toContain(term);
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    for (const term of ["PRJ-5721", "PRJ-5724", "PRJ-5725", "dual-review-v1", "legal-escalation-v1", "methodology-transparency-v1", "HUMAN_REVIEW_LEGAL_METHODOLOGY.md"]) expect(changelog).toContain(term);
  });
});
