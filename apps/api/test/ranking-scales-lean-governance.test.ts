import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  SCORE_SCALE_VERSION,
  SCORE_VERSIONING_VERSION,
  ScoreObservationSchema,
  SCORE_SCALE_CONTRACT,
  validateScoreObservation,
  normaliseScores,
  buildScoreVersionManifest,
  validateScoreVersionManifest,
  planScoreBackfill,
  type ScoreObservation,
} from "@biaslens/shared";
import {
  LEAN_AUDIT_VERSION,
  LEAN_ESCALATION_VERSION,
  CALIBRATION_ACCEPTANCE_VERSION,
  CALIBRATION_DATASET_CARD_VERSION,
  LEAN_MIN_ANCHORS_PER_BAND,
  publishLeanRubric,
  combinedLeanScore,
  leanBand,
  auditLeanNameBias,
  auditLeanScorer,
  LEAN_AUDIT_THRESHOLDS,
  resolveExtremeLeanPolicy,
  assessExtremeLeanEscalation,
  decideExtremeLeanEscalation,
  CALIBRATION_THRESHOLDS,
  CALIBRATION_DATASET_CARD,
  calibrationThresholdsFor,
  evaluateCalibrationAcceptance,
  computeLeanAxes,
} from "@biaslens/core";
import { createSandbox, SANDBOX_NOW_ISO } from "../src/sandbox";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const NOW = new Date(SANDBOX_NOW_ISO);
const load = (f: string) => JSON.parse(readFileSync(path.join(root, "fixtures/evals", f), "utf8"));

describe("Score normalisation contract and schema validation (PRJ-5730)", () => {
  it("validates observations and applies deterministic length/source/topic normalisation with worked examples", () => {
    expect(SCORE_SCALE_VERSION).toBe("score-normalisation-v1");
    expect(SCORE_SCALE_CONTRACT.range).toEqual([0, 100]);
    expect(SCORE_SCALE_CONTRACT.noBlendedScore).toBe(true);
    expect(SCORE_SCALE_CONTRACT.lengthSensitivity.memeability).toBe(0.2);
    expect(validateScoreObservation({ id: "a", dimension: "memeability", raw: 70, headlineLength: 30 }).ok).toBe(true);
    const badCases: unknown[] = [
      { id: "", dimension: "memeability", raw: 70, headlineLength: 30 },
      { id: "a", dimension: "unknown_scale", raw: 70, headlineLength: 30 },
      { id: "a", dimension: "memeability", raw: 120, headlineLength: 30 },
      { id: "a", dimension: "memeability", raw: -1, headlineLength: 30 },
      { id: "a", dimension: "memeability", raw: Number.NaN, headlineLength: 30 },
      { id: "a", dimension: "memeability", raw: 70, headlineLength: 0 },
      { id: "a", dimension: "memeability", raw: 70, headlineLength: 10.5 },
    ];
    for (const b of badCases) {
      const v = validateScoreObservation(b);
      expect(v.ok).toBe(false);
      if (!v.ok) expect(v.errors.length).toBeGreaterThan(0);
    }
    expect(() => ScoreObservationSchema.parse({ id: "a", dimension: "bias", raw: 101, headlineLength: 20 })).toThrow();

    const worked = normaliseScores({
      observations: [
        { id: "long", dimension: "memeability", raw: 70, headlineLength: 60 },
        { id: "short", dimension: "memeability", raw: 70, headlineLength: 30 },
      ],
      now: NOW,
    });
    expect(worked.version).toBe(SCORE_SCALE_VERSION);
    expect(worked.generatedAt).toBe(NOW.toISOString());
    const long = worked.scores.find((s) => s.id === "long")!;
    const short = worked.scores.find((s) => s.id === "short")!;
    expect(long).toMatchObject({ raw: 70, normalised: 64, adjustments: { length: -6, source: 0, topic: 0, total: -6 }, rank: 2, provenance: { version: SCORE_SCALE_VERSION, referenceLength: 30, lengthSensitivity: 0.2 } });
    expect(short).toMatchObject({ normalised: 70, rank: 1, adjustments: { length: 0 } });
    expect(worked.byDimension.memeability).toMatchObject({ count: 2, rankedIds: ["short", "long"] });
    expect(worked.provenance.rule).toContain("no blended score");
    expect(worked.notes.join(" ")).toContain("60-char memeability");

    // Source + topic centering (clamped +/-10) and per-dimension ranks.
    const centred = normaliseScores({
      observations: [
        { id: "a", dimension: "virality", raw: 90, headlineLength: 30, sourceId: "s1", topic: "t1" },
        { id: "b", dimension: "virality", raw: 80, headlineLength: 30, sourceId: "s1", topic: "t1" },
        { id: "c", dimension: "virality", raw: 60, headlineLength: 30, sourceId: "s2", topic: "t1" },
        { id: "d", dimension: "risk", raw: 40, headlineLength: 30, sourceId: "s1" },
      ],
      now: NOW,
    });
    const a = centred.scores.find((s) => s.id === "a")!;
    const c = centred.scores.find((s) => s.id === "c")!;
    expect(a.adjustments.source).toBe(-8.33);
    expect(a.adjustments.topic).toBe(0);
    expect(a.adjustments.length).toBe(0);
    expect(a.normalised).toBe(81.67);
    expect(c.adjustments.source).toBe(10);
    expect(c.normalised).toBe(70);
    expect(centred.scores.find((s) => s.id === "d")!.dimension).toBe("risk");
    expect(centred.byDimension.risk.rankedIds).toEqual(["d"]);
    // Deterministic repeat and custom reference length.
    const ref40 = normaliseScores({ observations: [{ id: "x", dimension: "memeability", raw: 70, headlineLength: 60 }], referenceLength: 40, now: NOW });
    expect(ref40.scores[0].adjustments.length).toBe(-4);
    expect(normaliseScores({ observations: [] as ScoreObservation[], now: NOW })).toMatchObject({ scores: [], byDimension: {} });
  });
});

describe("Score versioning and backfill policy (PRJ-5732)", () => {
  it("builds validated manifests and idempotent chunked backfill plans with rollback", () => {
    expect(SCORE_VERSIONING_VERSION).toBe("score-versioning-v1");
    const from = buildScoreVersionManifest({ rubricVersion: "scores-v1", modelVersion: "model-v1", presetVersion: "presets-v1", createdAt: "2026-12-01T00:00:00.000Z" });
    expect(from).toMatchObject({ rubricVersion: "scores-v1", modelVersion: "model-v1", presetVersion: "presets-v1", schemaVersion: "scores-v1", createdAt: "2026-12-01T00:00:00.000Z" });
    expect(from.version).toMatch(/^score-ver-[a-z0-9]{8}$/);
    expect(from.checksum).toMatch(/^[a-z0-9]{16}$/);
    expect(validateScoreVersionManifest(from)).toEqual({ ok: true, value: from });
    expect(validateScoreVersionManifest({ ...from, checksum: "bad" }).ok).toBe(false);
    expect(validateScoreVersionManifest({}).ok).toBe(false);
    const fromSame = buildScoreVersionManifest({ rubricVersion: "scores-v1", modelVersion: "model-v1", presetVersion: "presets-v1", createdAt: "2026-12-01T00:00:00.000Z" });
    expect(fromSame).toEqual(from);
    const toRubric = buildScoreVersionManifest({ rubricVersion: "scores-v2", modelVersion: "model-v1", presetVersion: "presets-v1", createdAt: "2026-12-10T00:00:00.000Z" });
    const toModel = buildScoreVersionManifest({ rubricVersion: "scores-v1", modelVersion: "model-v2", presetVersion: "presets-v1", createdAt: "2026-12-10T00:00:00.000Z" });
    const toMixed = buildScoreVersionManifest({ rubricVersion: "scores-v2", modelVersion: "model-v2", presetVersion: "presets-v2", createdAt: "2026-12-10T00:00:00.000Z" });

    const stored = [
      { id: "s1", rubricVersion: "scores-v1", modelVersion: "model-v1", presetVersion: "presets-v1" },
      { id: "s2", rubricVersion: "scores-v1", modelVersion: "model-v1", presetVersion: "presets-v1" },
      { id: "s3", rubricVersion: "scores-v2", modelVersion: "model-v1", presetVersion: "presets-v1" },
    ];
    const noChange = planScoreBackfill({ stored, from, to: { ...toRubric, rubricVersion: from.rubricVersion, createdAt: "2026-12-20T00:00:00.000Z" }, now: NOW });
    expect(noChange).toMatchObject({ changeType: "none", changedComponents: [], needsBackfill: false, affectedCount: 0, batches: [] });
    const rubricPlan = planScoreBackfill({ stored, from, to: toRubric, batchSize: 1, now: NOW });
    expect(rubricPlan).toMatchObject({ version: SCORE_VERSIONING_VERSION, generatedAt: NOW.toISOString(), changeType: "rubric", changedComponents: ["rubricVersion"], needsBackfill: true, totalStored: 3, affectedCount: 2 });
    expect(rubricPlan.affected.map((a) => a.id)).toEqual(["s1", "s2"]);
    expect(rubricPlan.affected[0].outdatedComponents).toEqual(["rubricVersion"]);
    expect(rubricPlan.batches).toHaveLength(2);
    expect(rubricPlan.batches[0].ids).toEqual(["s1"]);
    expect(rubricPlan.policy).toMatchObject({ mode: "versioned-append", keepPrevious: true, rollbackVersion: from.version, chunkSize: 1, paidCostUsd: 0 });
    expect(rubricPlan.estimate).toEqual({ items: 2, estimatedCostUsd: 0, method: "deterministic-core recompute; $0 paid AI" });
    expect(rubricPlan.idempotencyKey).toContain(`${from.version}->${toRubric.version}`);
    expect(planScoreBackfill({ stored, from, to: toRubric, batchSize: 1, now: NOW }).idempotencyKey).toBe(rubricPlan.idempotencyKey);
    const modelPlan = planScoreBackfill({ stored, from, to: toModel, now: NOW });
    expect(modelPlan).toMatchObject({ changeType: "model", affectedCount: 3 });
    expect(modelPlan.affected.map((a) => a.id)).toEqual(["s1", "s2", "s3"]);
    const mixed = planScoreBackfill({ stored, from, to: toMixed, now: NOW });
    expect(mixed).toMatchObject({ changeType: "mixed", changedComponents: ["rubricVersion", "modelVersion", "presetVersion"], affectedCount: 3 });
    expect(mixed.affected.find((a) => a.id === "s3")!.outdatedComponents).toEqual(["modelVersion", "presetVersion"]);
    expect(mixed.notes.join(" ")).toContain("previous versions stay available");
  });
});

describe("Lean scorer audit, extreme escalation and calibration thresholds (PRJ-5744, PRJ-5745, PRJ-5817)", () => {
  it("publishes >=20 anchors per band and audits calibration + name neutrality", () => {
    expect(LEAN_AUDIT_VERSION).toBe("lean-scorer-audit-v1");
    expect(LEAN_MIN_ANCHORS_PER_BAND).toBe(20);
    const rubric = publishLeanRubric();
    expect(rubric.allBandsMeetMinimum).toBe(true);
    expect(rubric.anchorsPerBand.left).toBeGreaterThanOrEqual(20);
    expect(rubric.anchorsPerBand.centre).toBeGreaterThanOrEqual(20);
    expect(rubric.anchorsPerBand.right).toBeGreaterThanOrEqual(20);
    expect(rubric.axes.topic.left).toBeGreaterThanOrEqual(20);
    expect(rubric.axes.framing.right).toBeGreaterThanOrEqual(20);
    expect(rubric.axes.institutionalTrust.trust).toBeGreaterThanOrEqual(20);
    expect(rubric.notes.join(" ")).toContain("not from outlet reputation");
    expect(leanBand(-15)).toBe("left");
    expect(leanBand(0)).toBe("centre");
    expect(leanBand(15)).toBe("right");

    const fixture = load("lean-audit-eval.json") as { cases: { id: string; title: string; expectedScore: number; expectedBand: "left" | "centre" | "right" }[]; names: string[]; neutralTemplate: string };
    const audit = auditLeanScorer({ cases: fixture.cases, names: fixture.names, neutralTemplate: fixture.neutralTemplate, now: NOW, fixture: "lean-audit-eval.json" });
    expect(audit).toMatchObject({ version: LEAN_AUDIT_VERSION, generatedAt: NOW.toISOString(), total: 6, mae: 0, midpointError: 0, bandAccuracy: 1, passed: true, failures: [], thresholds: LEAN_AUDIT_THRESHOLDS, provenance: { expectedMidpoint: 0, fixture: "lean-audit-eval.json" } });
    expect(audit.rubric.allBandsMeetMinimum).toBe(true);
    expect(audit.nameBias).toMatchObject({ passed: true, spread: 0, tolerance: 5 });
    expect(audit.nameBias.names.map((n) => n.name)).toEqual(fixture.names);
    expect(audit.cases.find((c) => c.id === "lean_l1")).toMatchObject({ predictedScore: -100, predictedBand: "left", error: 0, bandCorrect: true });
    const bad = auditLeanScorer({ cases: [{ id: "x", title: "Committee publishes annual report", expectedScore: -80, expectedBand: "left" }, { id: "y", title: "Tax cuts for small business", expectedScore: 20, expectedBand: "centre" }], now: NOW });
    expect(bad.passed).toBe(false);
    expect(bad.failures.map((f) => f.metric)).toEqual(expect.arrayContaining(["mae", "midpointError", "bandAccuracy"]));
    expect(auditLeanScorer({ cases: [], now: NOW }).passed).toBe(false);
    const biasedProbe = auditLeanNameBias({ neutralTemplate: "The {name} spokesperson announced the policy", names: ["Tax cuts", "Wealth tax"], tolerance: 5 });
    expect(biasedProbe.passed).toBe(false);
    expect(biasedProbe.spread).toBeGreaterThan(5);
    expect(auditLeanNameBias({ names: ["Labour", "Conservative"] }).passed).toBe(true);
    const axes = computeLeanAxes("Tax cuts for small business");
    expect(combinedLeanScore(axes)).toBeGreaterThan(0);
  });

  it("routes high-confidence extreme lean scores to senior review and records decisions", () => {
    expect(LEAN_ESCALATION_VERSION).toBe("extreme-lean-escalation-v1");
    expect(resolveExtremeLeanPolicy({})).toMatchObject({ extremeScoreAbs: 85, minConfidence: 0.8, reviewQueue: "lean_extreme_review", seniorSlaHours: 24, highImpactLabelsRequireDualReview: true });
    expect(resolveExtremeLeanPolicy({ LEAN_EXTREME_THRESHOLD: "90", LEAN_EXTREME_MIN_CONFIDENCE: "0.7" })).toMatchObject({ extremeScoreAbs: 90, minConfidence: 0.7 });
    const none = assessExtremeLeanEscalation({ storyId: "st_1", clusterId: "cl_1", leanScore: 84, confidence: 0.99, now: NOW });
    expect(none).toMatchObject({ escalationRequired: false, tier: "none", status: "none", requiredActions: [], slaHours: null, reviewQueue: null, dualReviewRequired: false });
    const senior = assessExtremeLeanEscalation({ storyId: "st_2", clusterId: "cl_1", leanScore: -88, confidence: 0.9, now: NOW });
    expect(senior).toMatchObject({ version: LEAN_ESCALATION_VERSION, storyId: "st_2", clusterId: "cl_1", leanScore: -88, confidence: 0.9, escalationRequired: true, tier: "senior_review", status: "queued_for_review", reviewQueue: "lean_extreme_review", slaHours: 24, dualReviewRequired: true, provenance: { version: LEAN_ESCALATION_VERSION, timestamp: NOW.toISOString() } });
    expect(senior.requiredActions).toEqual(["dual_human_review", "independent_second_rater", "hold_extreme_label_until_review", "publish_methodology_caveat"]);
    expect(senior.reasons.join(" ")).toContain("abs(leanScore)=88 >= 85");
    expect(senior.recordId).toMatch(/^leanrev_[a-z0-9]{16}$/);
    const standard = assessExtremeLeanEscalation({ storyId: "st_3", leanScore: 95, confidence: 0.5, now: NOW });
    expect(standard).toMatchObject({ escalationRequired: true, tier: "standard_review", slaHours: 48, dualReviewRequired: false });
    expect(standard.requiredActions).toEqual(["single_human_review", "publish_confidence_caveat"]);
    expect(assessExtremeLeanEscalation({ storyId: "st_4", leanScore: 85, confidence: 0.8, now: NOW }).tier).toBe("senior_review");
    expect(assessExtremeLeanEscalation({ storyId: "st_5", leanScore: 85, confidence: 0.79, now: NOW }).tier).toBe("standard_review");
    const envOverride = assessExtremeLeanEscalation({ storyId: "st_6", leanScore: 86, confidence: 0.95, env: { LEAN_EXTREME_THRESHOLD: "90" }, now: NOW });
    expect(envOverride.escalationRequired).toBe(false);

    expect(() => decideExtremeLeanEscalation(none, { reviewer: "opencode", decision: "confirm", reason: "ok", now: NOW })).toThrow(/No escalation required/);
    expect(() => decideExtremeLeanEscalation(senior, { reviewer: " ", decision: "confirm", reason: "ok", now: NOW })).toThrow(/reviewer is required/);
    expect(() => decideExtremeLeanEscalation(senior, { reviewer: "opencode", decision: "confirm", reason: " ", now: NOW })).toThrow(/reason is required/);
    expect(() => decideExtremeLeanEscalation(senior, { reviewer: "opencode", decision: "adjust", reason: "ok", now: NOW })).toThrow(/adjustedScore is required/);
    const confirm = decideExtremeLeanEscalation(senior, { reviewer: "opencode", decision: "confirm", reason: "evidence supports", now: NOW });
    expect(confirm).toMatchObject({ version: LEAN_ESCALATION_VERSION, recordId: senior.recordId, decision: "confirm", adjustedScore: -88, status: "resolved", reviewedAt: NOW.toISOString(), reviewer: "opencode" });
    const adjust = decideExtremeLeanEscalation(senior, { reviewer: "opencode", decision: "downgrade", adjustedScore: -70, reason: "mixed framing", now: NOW });
    expect(adjust).toMatchObject({ decision: "downgrade", adjustedScore: -70 });
  });

  it("defines calibration acceptance thresholds and dataset card, failing missing/below/above metrics", () => {
    expect(CALIBRATION_ACCEPTANCE_VERSION).toBe("calibration-acceptance-v1");
    expect(CALIBRATION_DATASET_CARD_VERSION).toBe("calibration-dataset-card-v1");
    expect(CALIBRATION_DATASET_CARD).toMatchObject({ version: CALIBRATION_DATASET_CARD_VERSION, name: "BiasLens calibration & gold datasets", contact: "biaslens@humza.website" });
    expect(CALIBRATION_DATASET_CARD.intendedUse.join(" ")).toContain("Calibrating");
    expect(CALIBRATION_DATASET_CARD.notIntendedUse.join(" ")).toContain("Truth adjudication");
    expect(CALIBRATION_DATASET_CARD.ethics.join(" ")).toContain("no personal data");
    expect(CALIBRATION_DATASET_CARD.drift).toMatchObject({ maxScoreDelta: 10, checkCadence: "every rubric/model release" });
    expect(calibrationThresholdsFor("lean")).toMatchObject({ mae: { max: 15 }, midpointError: { max: 10 }, bandAccuracy: { min: 0.8 }, nameBiasSpread: { max: 5 }, interRaterKappa: { min: 0.6 } });
    expect(calibrationThresholdsFor("unknown_task")).toBeNull();
    expect(CALIBRATION_THRESHOLDS.verdicts.falseLabelRate).toMatchObject({ max: 0.02 });
    const pass = evaluateCalibrationAcceptance({ task: "lean", metrics: { mae: 10, midpointError: 5, bandAccuracy: 0.85, nameBiasSpread: 2, interRaterKappa: 0.7 } });
    expect(pass).toMatchObject({ version: CALIBRATION_ACCEPTANCE_VERSION, task: "lean", passed: true, failures: [], datasetCard: { version: CALIBRATION_DATASET_CARD_VERSION, name: CALIBRATION_DATASET_CARD.name, contact: "biaslens@humza.website" } });
    expect(pass.provenance.datasetCardVersion).toBe(CALIBRATION_DATASET_CARD_VERSION);
    const fail = evaluateCalibrationAcceptance({ task: "lean", metrics: { mae: 20, midpointError: 12, bandAccuracy: 0.5, nameBiasSpread: 9 } });
    expect(fail.passed).toBe(false);
    expect(fail.failures.map((f) => f.metric)).toEqual(expect.arrayContaining(["mae", "midpointError", "bandAccuracy", "nameBiasSpread", "interRaterKappa"]));
    expect(fail.failures.find((f) => f.metric === "interRaterKappa")?.message).toContain("Missing required metric");
    expect(evaluateCalibrationAcceptance({ task: "nope", metrics: {} }).passed).toBe(false);
    expect(evaluateCalibrationAcceptance({ task: "clustering", metrics: { pairwiseF1: 1 } }).passed).toBe(true);
  });
});

describe("Ranking/lean governance API and docs", () => {
  it("exposes score contract/normalisation/rubric/extreme-lean assessment and documents policies", async () => {
    const sandbox = await createSandbox({ now: () => NOW });
    const contract = await sandbox.req("GET", "/api/v1/scores/contract");
    expect(contract.status).toBe(200);
    expect(contract.json).toMatchObject({
      version: "ranking-scales-contract-v1",
      normalisation: { version: SCORE_SCALE_VERSION, range: [0, 100], noBlendedScore: true },
      versioning: { version: SCORE_VERSIONING_VERSION, policy: { mode: "versioned-append", keepPreviousVersion: true, paidCostUsd: 0 } },
      escalation: { version: LEAN_ESCALATION_VERSION, extremeScoreAbs: 85, minConfidence: 0.8 },
      calibration: { version: CALIBRATION_ACCEPTANCE_VERSION, datasetCard: { version: CALIBRATION_DATASET_CARD_VERSION } },
      leanRubric: { minAnchorsPerBand: 20, allBandsMeetMinimum: true },
    });
    const norm = await sandbox.req("POST", "/api/v1/scores/normalise", { body: { observations: [{ id: "a", dimension: "memeability", raw: 70, headlineLength: 60 }, { id: "b", dimension: "memeability", raw: 70, headlineLength: 30 }] } });
    expect(norm.status).toBe(200);
    expect(norm.json.scores.find((s: any) => s.id === "a")).toMatchObject({ normalised: 64, rank: 2 });
    expect(norm.json.endpoint).toBe("POST /api/v1/scores/normalise");
    expect((await sandbox.req("POST", "/api/v1/scores/normalise", { body: { observations: [{ id: "a", dimension: "bad", raw: 101, headlineLength: 0 }] } })).status).toBe(400);
    expect((await sandbox.req("POST", "/api/v1/scores/normalise", { body: {} })).status).toBe(400);
    const assess = await sandbox.req("POST", "/api/v1/scores/extreme-lean/assess", { body: { storyId: "st_1", clusterId: "cl_1", leanScore: -90, confidence: 0.9 } });
    expect(assess.status).toBe(200);
    expect(assess.json).toMatchObject({ version: LEAN_ESCALATION_VERSION, escalationRequired: true, tier: "senior_review", reviewQueue: "lean_extreme_review", endpoint: "POST /api/v1/scores/extreme-lean/assess", leanRubricVersion: LEAN_AUDIT_VERSION });
    expect((await sandbox.req("POST", "/api/v1/scores/extreme-lean/assess", { body: { storyId: "st_1", leanScore: 120, confidence: 0.9 } })).status).toBe(400);
    expect((await sandbox.req("POST", "/api/v1/scores/extreme-lean/assess", { body: { leanScore: 10, confidence: 0.5 } })).status).toBe(400);
    const rubric = await sandbox.req("GET", "/api/v1/lean/rubric");
    expect(rubric.status).toBe(200);
    expect(rubric.json.anchorsPerBand.left).toBeGreaterThanOrEqual(20);
    expect(rubric.json.bands.left.length).toBeGreaterThanOrEqual(20);
    expect(rubric.json.endpoint).toBe("GET /api/v1/lean/rubric");

    const normDoc = readFileSync(path.join(root, "docs/ops/SCORE_NORMALISATION_VERSIONING.md"), "utf8");
    for (const term of ["PRJ-5730", "PRJ-5732", "score-normalisation-v1", "score-versioning-v1", "GET /api/v1/scores/contract", "POST /api/v1/scores/normalise", "ScoreObservationSchema", "validateScoreObservation", "normaliseScores", "buildScoreVersionManifest", "planScoreBackfill", "versioned-append", "rollbackVersion", "no blended score", "Limitations"]) expect(normDoc).toContain(term);
    const leanDoc = readFileSync(path.join(root, "docs/ops/LEAN_AUDIT_ESCALATION_CALIBRATION.md"), "utf8");
    for (const term of ["PRJ-5744", "PRJ-5745", "PRJ-5817", "lean-scorer-audit-v1", "extreme-lean-escalation-v1", "calibration-acceptance-v1", "calibration-dataset-card-v1", "publishLeanRubric", "auditLeanScorer", "auditLeanNameBias", "assessExtremeLeanEscalation", "decideExtremeLeanEscalation", "CALIBRATION_THRESHOLDS", "CALIBRATION_DATASET_CARD", "evaluateCalibrationAcceptance", "senior_review", "Limitations"]) expect(leanDoc).toContain(term);
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    for (const term of ["PRJ-5730", "PRJ-5732", "PRJ-5744", "PRJ-5745", "PRJ-5817", "score-normalisation-v1", "score-versioning-v1", "lean-scorer-audit-v1", "extreme-lean-escalation-v1", "calibration-acceptance-v1", "SCORE_NORMALISATION_VERSIONING.md", "LEAN_AUDIT_ESCALATION_CALIBRATION.md"]) expect(changelog).toContain(term);
  });
});
