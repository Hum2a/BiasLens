/**
 * Lean scorer name-bias audit, high-confidence extreme-lean escalation path and
 * pre-launch calibration acceptance thresholds + dataset card (PRJ-5744, PRJ-5745, PRJ-5817).
 * Deterministic/offline; human review gates remain required before extreme labels publish.
 */
import {
  TOPIC_LEAN_ANCHORS,
  FRAMING_LEAN_ANCHORS,
  INSTITUTIONAL_TRUST_ANCHORS,
  NEUTRAL_LEAN_MIDPOINT,
  LEAN_AXES_VERSION,
} from "@biaslens/shared";
import { computeLeanAxes, type LeanAxes } from "./leanAxes";

export const LEAN_AUDIT_VERSION = "lean-scorer-audit-v1";
export const LEAN_ESCALATION_VERSION = "extreme-lean-escalation-v1";
export const CALIBRATION_ACCEPTANCE_VERSION = "calibration-acceptance-v1";
export const CALIBRATION_DATASET_CARD_VERSION = "calibration-dataset-card-v1";
export const LEAN_MIN_ANCHORS_PER_BAND = 20;

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}
function hash16(s: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

/** Combined lean score from text axes (topic 50% + framing 50%); not outlet-reputation based. */
export function combinedLeanScore(axes: LeanAxes): number {
  return Math.round(0.5 * axes.topicLean.score + 0.5 * axes.framingLean.score);
}

export function leanBand(score: number): "left" | "centre" | "right" {
  return score <= -15 ? "left" : score >= 15 ? "right" : "centre";
}

export interface LeanRubricPublication {
  version: string;
  axesVersion: string;
  bands: { left: string[]; centre: string[]; right: string[] };
  anchorsPerBand: { left: number; centre: number; right: number };
  minAnchorsPerBand: number;
  allBandsMeetMinimum: boolean;
  axes: { topic: { left: number; right: number; centre: number }; framing: { left: number; right: number; centre: number }; institutionalTrust: { trust: number; distrust: number } };
  notes: string[];
}

/** Published rubric with all bands and anchor counts (topic + framing union per band). */
export function publishLeanRubric(): LeanRubricPublication {
  const left = [...new Set([...TOPIC_LEAN_ANCHORS.left, ...FRAMING_LEAN_ANCHORS.left])];
  const right = [...new Set([...TOPIC_LEAN_ANCHORS.right, ...FRAMING_LEAN_ANCHORS.right])];
  const centre = [...new Set([...TOPIC_LEAN_ANCHORS.centre, ...FRAMING_LEAN_ANCHORS.centre])];
  const counts = { left: left.length, centre: centre.length, right: right.length };
  return {
    version: LEAN_AUDIT_VERSION,
    axesVersion: LEAN_AXES_VERSION,
    bands: { left, centre, right },
    anchorsPerBand: counts,
    minAnchorsPerBand: LEAN_MIN_ANCHORS_PER_BAND,
    allBandsMeetMinimum: counts.left >= LEAN_MIN_ANCHORS_PER_BAND && counts.centre >= LEAN_MIN_ANCHORS_PER_BAND && counts.right >= LEAN_MIN_ANCHORS_PER_BAND,
    axes: {
      topic: { left: TOPIC_LEAN_ANCHORS.left.length, right: TOPIC_LEAN_ANCHORS.right.length, centre: TOPIC_LEAN_ANCHORS.centre.length },
      framing: { left: FRAMING_LEAN_ANCHORS.left.length, right: FRAMING_LEAN_ANCHORS.right.length, centre: FRAMING_LEAN_ANCHORS.centre.length },
      institutionalTrust: { trust: INSTITUTIONAL_TRUST_ANCHORS.trust.length, distrust: INSTITUTIONAL_TRUST_ANCHORS.distrust.length },
    },
    notes: [
      "Lean is computed text-first from separate topic/framing/trust axes, not from outlet reputation.",
      "Each band publishes >=20 anchors; neutral midpoint is calibrated around 0 with a small tolerance.",
      "Party, politician and policy names are audited for score spread; names should not move neutral sentences.",
    ],
  };
}

export interface LeanNameBiasProbe {
  version: string;
  template: string;
  names: { name: string; score: number; band: string; axes: { topic: number; framing: number } }[];
  spread: number;
  tolerance: number;
  passed: boolean;
  provenance: { version: string; rule: string; sampleSize: number };
}

/** Swap party/politician/policy names in a neutral sentence and verify their scores do not diverge. */
export function auditLeanNameBias(input: { neutralTemplate?: string; names: string[]; tolerance?: number }): LeanNameBiasProbe {
  const template = input.neutralTemplate?.includes("{name}")
    ? input.neutralTemplate
    : "The {name} spokesperson announced the policy in a statement.";
  const tolerance = Number.isFinite(Number(input.tolerance)) ? Math.max(0, Number(input.tolerance)) : 5;
  const names = input.names.map((name) => {
    const axes = computeLeanAxes(template.replace(/\{name\}/g, name));
    const score = combinedLeanScore(axes);
    return { name, score, band: leanBand(score), axes: { topic: axes.topicLean.score, framing: axes.framingLean.score } };
  });
  const scores = names.map((n) => n.score);
  const spread = scores.length ? Math.max(...scores) - Math.min(...scores) : 0;
  return {
    version: LEAN_AUDIT_VERSION,
    template,
    names,
    spread,
    tolerance,
    passed: spread <= tolerance,
    provenance: { version: LEAN_AUDIT_VERSION, rule: "name-swap neutrality probe on combined topic/framing lean score", sampleSize: names.length },
  };
}

export interface LeanCalibrationCase {
  id: string;
  title: string;
  excerpt?: string | null;
  expectedScore: number;
  expectedBand: "left" | "centre" | "right";
}

export interface LeanScorerAuditReport {
  version: string;
  generatedAt: string;
  total: number;
  rubric: { anchorsPerBand: { left: number; centre: number; right: number }; minAnchorsPerBand: number; allBandsMeetMinimum: boolean; axes: LeanRubricPublication["axes"] };
  mae: number;
  midpointError: number;
  bandAccuracy: number;
  nameBias: LeanNameBiasProbe;
  thresholds: { maxMae: number; maxMidpointError: number; maxBandAccuracyMin: number; maxNameBiasSpread: number };
  cases: { id: string; title: string; expectedScore: number; predictedScore: number; expectedBand: string; predictedBand: string; error: number; bandCorrect: boolean; axes: { topic: number; framing: number; trust: number } }[];
  failures: { metric: string; value: number; threshold: number; message: string }[];
  passed: boolean;
  provenance: { version: string; axesVersion: string; rule: string; expectedMidpoint: number; fixture?: string };
  notes: string[];
}

export const LEAN_AUDIT_THRESHOLDS = { maxMae: 20, maxMidpointError: 15, maxBandAccuracyMin: 0.75, maxNameBiasSpread: 5 };

/** Audit lean scorer against labelled cases + name-swap neutrality, gating on MAE/midpoint/band accuracy/spread. */
export function auditLeanScorer(input: {
  cases: LeanCalibrationCase[];
  names?: string[];
  neutralTemplate?: string;
  thresholds?: Partial<typeof LEAN_AUDIT_THRESHOLDS>;
  now?: Date;
  fixture?: string;
}): LeanScorerAuditReport {
  const now = input.now ?? new Date();
  const thresholds = { ...LEAN_AUDIT_THRESHOLDS, ...(input.thresholds ?? {}) };
  const rubricPub = publishLeanRubric();
  const cases = input.cases.map((c) => {
    const axes = computeLeanAxes(c.title, c.excerpt);
    const predictedScore = combinedLeanScore(axes);
    const predictedBand = leanBand(predictedScore);
    return { id: c.id, title: c.title, expectedScore: c.expectedScore, predictedScore, expectedBand: c.expectedBand, predictedBand, error: Math.abs(predictedScore - c.expectedScore), bandCorrect: predictedBand === c.expectedBand, axes: { topic: axes.topicLean.score, framing: axes.framingLean.score, trust: axes.institutionalTrust.score } };
  });
  const mae = cases.length ? round2(cases.reduce((s, c) => s + c.error, 0) / cases.length) : 0;
  const centreCases = cases.filter((c) => c.expectedBand === "centre");
  const midpointError = centreCases.length ? round2(centreCases.reduce((s, c) => s + Math.abs(c.predictedScore - NEUTRAL_LEAN_MIDPOINT), 0) / centreCases.length) : 0;
  const bandAccuracy = cases.length ? round4(cases.filter((c) => c.bandCorrect).length / cases.length) : 0;
  const nameBias = auditLeanNameBias({ names: input.names ?? ["Labour", "Conservative", "Liberal Democrats", "SNP", "Reform UK", "Green Party"], neutralTemplate: input.neutralTemplate, tolerance: thresholds.maxNameBiasSpread });
  const failures: LeanScorerAuditReport["failures"] = [];
  if (!rubricPub.allBandsMeetMinimum) failures.push({ metric: "anchorsPerBand", value: Math.min(...Object.values(rubricPub.anchorsPerBand)), threshold: LEAN_MIN_ANCHORS_PER_BAND, message: "A lean band has fewer than 20 published anchors" });
  if (cases.length === 0) failures.push({ metric: "cases", value: 0, threshold: 1, message: "No calibration cases supplied" });
  if (mae > thresholds.maxMae) failures.push({ metric: "mae", value: mae, threshold: thresholds.maxMae, message: `Lean MAE ${mae} exceeds ${thresholds.maxMae}` });
  if (midpointError > thresholds.maxMidpointError) failures.push({ metric: "midpointError", value: midpointError, threshold: thresholds.maxMidpointError, message: `Neutral midpoint error ${midpointError} exceeds ${thresholds.maxMidpointError}` });
  if (bandAccuracy < thresholds.maxBandAccuracyMin) failures.push({ metric: "bandAccuracy", value: bandAccuracy, threshold: thresholds.maxBandAccuracyMin, message: `Band accuracy ${bandAccuracy} below ${thresholds.maxBandAccuracyMin}` });
  if (!nameBias.passed) failures.push({ metric: "nameBiasSpread", value: nameBias.spread, threshold: thresholds.maxNameBiasSpread, message: `Name bias spread ${nameBias.spread} exceeds ${thresholds.maxNameBiasSpread}` });
  return {
    version: LEAN_AUDIT_VERSION,
    generatedAt: now.toISOString(),
    total: cases.length,
    rubric: { anchorsPerBand: rubricPub.anchorsPerBand, minAnchorsPerBand: LEAN_MIN_ANCHORS_PER_BAND, allBandsMeetMinimum: rubricPub.allBandsMeetMinimum, axes: rubricPub.axes },
    mae,
    midpointError,
    bandAccuracy,
    nameBias,
    thresholds,
    cases,
    failures,
    passed: failures.length === 0,
    provenance: { version: LEAN_AUDIT_VERSION, axesVersion: LEAN_AXES_VERSION, rule: "combined topic/framing score vs labelled expected scores; midpoint capture for centre; name-swap spread", expectedMidpoint: NEUTRAL_LEAN_MIDPOINT, fixture: input.fixture },
    notes: ["Rubric published with separate topic/framing/trust axes and >=20 anchors per band.", "Name-bias probe swaps party/politician/policy names in a neutral sentence; spread must be <= tolerance."],
  };
}

// ---------------- Extreme lean escalation path (PRJ-5745) ----------------

export interface ExtremeLeanPolicy {
  version: string;
  extremeScoreAbs: number;
  minConfidence: number;
  seniorSlaHours: number;
  standardSlaHours: number;
  reviewQueue: string;
  highImpactLabelsRequireDualReview: true;
}

export function resolveExtremeLeanPolicy(env: Record<string, string | undefined> = {}): ExtremeLeanPolicy {
  const scoreRaw = Number(env.LEAN_EXTREME_THRESHOLD ?? 85);
  const confRaw = Number(env.LEAN_EXTREME_MIN_CONFIDENCE ?? 0.8);
  return {
    version: LEAN_ESCALATION_VERSION,
    extremeScoreAbs: Number.isFinite(scoreRaw) ? clamp(Math.round(scoreRaw), 50, 100) : 85,
    minConfidence: Number.isFinite(confRaw) ? clamp(confRaw, 0, 1) : 0.8,
    seniorSlaHours: 24,
    standardSlaHours: 48,
    reviewQueue: "lean_extreme_review",
    highImpactLabelsRequireDualReview: true,
  };
}

export interface ExtremeLeanAssessment {
  version: string;
  storyId: string;
  clusterId: string | null;
  recordId: string;
  leanScore: number;
  confidence: number;
  policy: ExtremeLeanPolicy;
  escalationRequired: boolean;
  tier: "none" | "standard_review" | "senior_review";
  reasons: string[];
  requiredActions: string[];
  slaHours: number | null;
  reviewQueue: string | null;
  dualReviewRequired: boolean;
  status: "none" | "queued_for_review";
  provenance: { version: string; rule: string; timestamp: string };
  notes: string[];
}

export function assessExtremeLeanEscalation(input: {
  storyId: string;
  clusterId?: string | null;
  leanScore: number;
  confidence: number;
  env?: Record<string, string | undefined>;
  now?: Date;
}): ExtremeLeanAssessment {
  const now = input.now ?? new Date();
  const policy = resolveExtremeLeanPolicy(input.env ?? {});
  const score = clamp(Number(input.leanScore) || 0, -100, 100);
  const confidence = clamp(Number(input.confidence) || 0, 0, 1);
  const extreme = Math.abs(score) >= policy.extremeScoreAbs;
  const highConf = confidence >= policy.minConfidence;
  let tier: ExtremeLeanAssessment["tier"] = "none";
  const reasons: string[] = [];
  const actions: string[] = [];
  if (extreme) {
    reasons.push(`abs(leanScore)=${Math.abs(score)} >= ${policy.extremeScoreAbs}`);
    if (highConf) {
      tier = "senior_review";
      reasons.push(`confidence=${confidence} >= ${policy.minConfidence}`);
      actions.push("dual_human_review", "independent_second_rater", "hold_extreme_label_until_review", "publish_methodology_caveat");
    } else {
      tier = "standard_review";
      reasons.push(`confidence=${confidence} < ${policy.minConfidence}`);
      actions.push("single_human_review", "publish_confidence_caveat");
    }
  }
  const escalationRequired = tier !== "none";
  const recordId = `leanrev_${hash16(`${input.storyId}|${input.clusterId ?? ""}|${score}|${confidence}|${tier}`).slice(0, 16)}`;
  return {
    version: LEAN_ESCALATION_VERSION,
    storyId: input.storyId,
    clusterId: input.clusterId ?? null,
    recordId,
    leanScore: score,
    confidence,
    policy,
    escalationRequired,
    tier,
    reasons,
    requiredActions: actions,
    slaHours: tier === "senior_review" ? policy.seniorSlaHours : tier === "standard_review" ? policy.standardSlaHours : null,
    reviewQueue: escalationRequired ? policy.reviewQueue : null,
    dualReviewRequired: tier === "senior_review",
    status: escalationRequired ? "queued_for_review" : "none",
    provenance: { version: LEAN_ESCALATION_VERSION, rule: "abs(score)>=threshold -> review; confidence>=min -> senior dual review else standard review with caveat", timestamp: now.toISOString() },
    notes: ["High-confidence extreme lean scores never publish without escalation to the review queue.", "Senior review requires two independent reviewers and a methodology caveat."],
  };
}

export interface ExtremeLeanDecision {
  version: string;
  recordId: string;
  storyId: string;
  reviewer: string;
  decision: "confirm" | "adjust" | "downgrade";
  adjustedScore: number | null;
  reason: string;
  status: "resolved";
  reviewedAt: string;
}

/** Record a reviewer decision on an escalated extreme lean score (requires reviewer + reason; adjust/downgrade need score). */
export function decideExtremeLeanEscalation(
  assessment: ExtremeLeanAssessment,
  input: { reviewer: string; decision: "confirm" | "adjust" | "downgrade"; adjustedScore?: number; reason: string; now?: Date },
): ExtremeLeanDecision {
  if (!assessment.escalationRequired) throw new Error("No escalation required for this score");
  const reviewer = input.reviewer.trim();
  const reason = input.reason.trim();
  if (!reviewer) throw new Error("reviewer is required");
  if (!reason) throw new Error("reason is required");
  if ((input.decision === "adjust" || input.decision === "downgrade") && !Number.isFinite(Number(input.adjustedScore))) throw new Error("adjustedScore is required for adjust/downgrade");
  return {
    version: LEAN_ESCALATION_VERSION,
    recordId: assessment.recordId,
    storyId: assessment.storyId,
    reviewer,
    decision: input.decision,
    adjustedScore: input.decision === "confirm" ? assessment.leanScore : clamp(Number(input.adjustedScore), -100, 100),
    reason,
    status: "resolved",
    reviewedAt: (input.now ?? new Date()).toISOString(),
  };
}

// ---------------- Calibration acceptance thresholds + dataset card (PRJ-5817) ----------------

export interface CalibrationThresholds {
  [metric: string]: { min?: number; max?: number; description: string };
}

export const CALIBRATION_THRESHOLDS: Record<string, CalibrationThresholds> = {
  lean: {
    mae: { max: 15, description: "Lean MAE vs labelled calibration set" },
    midpointError: { max: 10, description: "Mean absolute deviation of centre-labelled headlines from neutral midpoint 0" },
    bandAccuracy: { min: 0.8, description: "left/centre/right band classification accuracy" },
    nameBiasSpread: { max: 5, description: "Max score spread when swapping party/politician/policy names in a neutral sentence" },
    interRaterKappa: { min: 0.6, description: "Double-labelling Cohen's kappa on subjective lean items" },
  },
  emotion: {
    macroF1: { min: 0.7, description: "Macro F1 across emotion labels" },
    interRaterKappa: { min: 0.6, description: "Double-labelling agreement" },
  },
  sentiment: {
    accuracy: { min: 0.85, description: "Agreement with labelled sentiment" },
    maxSliceErrorRate: { max: 0.25, description: "Worst source/topic/language slice error rate" },
    interRaterKappa: { min: 0.6, description: "Double-labelling agreement" },
  },
  clustering: {
    pairwiseF1: { min: 0.8, description: "Pairwise clustering F1 on gold stories" },
  },
  verdicts: {
    macroF1: { min: 0.8, description: "Per-verdict F1 floor" },
    falseLabelRate: { max: 0.02, description: "False/disputed rate ceiling before auto-labelling" },
  },
};

export const CALIBRATION_DATASET_CARD = {
  version: CALIBRATION_DATASET_CARD_VERSION,
  name: "BiasLens calibration & gold datasets",
  publisher: "BiasLens",
  contact: "biaslens@humza.website",
  intendedUse: ["Calibrating and validating scoring rubrics before rollout", "Regression gates across prompt/model/rubric changes", "Sliced audits by source, topic and language"],
  notIntendedUse: ["Declaring outlets or individuals biased as fact", "Truth adjudication or political persuasion", "Training models without human review/consent"],
  population: "Synthetic editorial headline/excerpt fixtures plus human-labelled gold items; no private user data.",
  slices: ["source", "topic", "language", "lean band", "emotion", "difficulty"],
  labelling: { doubleLabelTasks: ["lean", "sentiment", "topics", "verdicts"], minDoubleLabelRate: 0.3, minInterRaterKappa: 0.6, adjudicationRequired: true, labellingGuidelinesVersion: "labelling-guidelines-v1" },
  drift: { maxScoreDelta: 10, checkCadence: "every rubric/model release", trackedMetrics: ["mae", "bandAccuracy", "macroF1", "sliceErrorRate"] },
  ethics: ["Public metadata/headlines only; no personal data or publisher images.", "Scores are explainable estimates, not verdicts.", "Adjudications require explicit consent before export."],
  maintenance: { owner: "BiasLens maintainers", reviewCadence: "per calibration release", versioning: "calibration-dataset-card-v1 + gold-dataset-v1" },
  thresholds: CALIBRATION_THRESHOLDS,
  provenance: { version: CALIBRATION_ACCEPTANCE_VERSION, rule: "thresholds defined before scorer launch; dataset card published and cited in acceptance reports" },
};

export function calibrationThresholdsFor(task: string): CalibrationThresholds | null {
  return CALIBRATION_THRESHOLDS[task] ?? null;
}

export interface CalibrationAcceptanceReport {
  version: string;
  task: string;
  thresholds: CalibrationThresholds;
  metrics: Record<string, number>;
  passed: boolean;
  failures: { metric: string; value: number | null; threshold: { min?: number; max?: number }; message: string }[];
  datasetCard: { version: string; name: string; contact: string };
  provenance: { version: string; rule: string; datasetCardVersion: string };
  notes: string[];
}

/** Evaluate a task's calibration metrics against pre-defined acceptance thresholds. */
export function evaluateCalibrationAcceptance(input: { task: string; metrics: Record<string, number> }): CalibrationAcceptanceReport {
  const thresholds = calibrationThresholdsFor(input.task);
  if (!thresholds) {
    return {
      version: CALIBRATION_ACCEPTANCE_VERSION,
      task: input.task,
      thresholds: {},
      metrics: input.metrics,
      passed: false,
      failures: [{ metric: "task", value: null, threshold: {}, message: `No calibration thresholds defined for task ${input.task}` }],
      datasetCard: { version: CALIBRATION_DATASET_CARD.version, name: CALIBRATION_DATASET_CARD.name, contact: CALIBRATION_DATASET_CARD.contact },
      provenance: { version: CALIBRATION_ACCEPTANCE_VERSION, rule: "evaluate provided metrics vs pre-launch thresholds incl. agreement", datasetCardVersion: CALIBRATION_DATASET_CARD.version },
      notes: ["Dataset card published; thresholds must be met before scorer launch."],
    };
  }
  const failures: CalibrationAcceptanceReport["failures"] = [];
  for (const [metric, rule] of Object.entries(thresholds)) {
    const raw = input.metrics[metric];
    if (raw === undefined || !Number.isFinite(Number(raw))) {
      failures.push({ metric, value: null, threshold: { ...(rule.min !== undefined ? { min: rule.min } : {}), ...(rule.max !== undefined ? { max: rule.max } : {}) }, message: `Missing required metric ${metric}` });
      continue;
    }
    const value = Number(raw);
    if (rule.min !== undefined && value < rule.min) failures.push({ metric, value, threshold: { min: rule.min }, message: `${metric} ${value} below minimum ${rule.min}` });
    if (rule.max !== undefined && value > rule.max) failures.push({ metric, value, threshold: { max: rule.max }, message: `${metric} ${value} above maximum ${rule.max}` });
  }
  const rubricStrip = Object.fromEntries(Object.entries(thresholds).map(([k, v]) => [k, { ...(v.min !== undefined ? { min: v.min } : {}), ...(v.max !== undefined ? { max: v.max } : {}), description: v.description }]));
  return {
    version: CALIBRATION_ACCEPTANCE_VERSION,
    task: input.task,
    thresholds: rubricStrip as CalibrationThresholds,
    metrics: input.metrics,
    passed: failures.length === 0,
    failures,
    datasetCard: { version: CALIBRATION_DATASET_CARD.version, name: CALIBRATION_DATASET_CARD.name, contact: CALIBRATION_DATASET_CARD.contact },
    provenance: { version: CALIBRATION_ACCEPTANCE_VERSION, rule: "evaluate provided metrics vs pre-launch thresholds incl. agreement; dataset card cited", datasetCardVersion: CALIBRATION_DATASET_CARD.version },
    notes: ["Dataset card published; thresholds must be met before scorer launch.", "Missing required metrics fail acceptance."],
  };
}
