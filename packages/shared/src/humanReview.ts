/**
 * Dual-review adjudication for high-impact verdict disputes + legal/defamation risk
 * escalation with temporary ranking holds and audit-logged decisions
 * (PRJ-5721, PRJ-5724). Deterministic/offline; reviewer/adjudicator independence enforced.
 */
import { hashText64 } from "./memeDedupe";

// ---------------- Dual review & adjudication (PRJ-5721) ----------------

export const DUAL_REVIEW_VERSION = "dual-review-v1";
export const DUAL_REVIEW_POLICY = {
  version: DUAL_REVIEW_VERSION,
  highImpactVerdicts: ["false", "disputed"],
  defaultViralityThreshold: 60,
  requiredReviewers: 2,
  blindSecondReview: true,
  adjudicatorRequiredOnDisagreement: true,
  evidenceRequiredPerDecision: true,
  slaHours: 24,
  notes: [
    "False/disputed verdicts above the virality threshold require two independent reviewers.",
    "Second reviewer is blind to the first reviewer's decision until both have submitted.",
    "Disagreement requires an independent adjudicator; outcome and dissent are recorded.",
  ],
};

export interface DualReviewPolicy {
  version: string;
  enabled: boolean;
  viralityThreshold: number;
  highImpactVerdicts: string[];
  requiredReviewers: number;
  blindSecondReview: boolean;
  adjudicatorRequiredOnDisagreement: boolean;
  evidenceRequiredPerDecision: boolean;
}

export function resolveDualReviewPolicy(env: Record<string, string | undefined> = {}): DualReviewPolicy {
  const v = Number(env.DUAL_REVIEW_VIRALITY_THRESHOLD ?? DUAL_REVIEW_POLICY.defaultViralityThreshold);
  return {
    version: DUAL_REVIEW_VERSION,
    enabled: env.DUAL_REVIEW_ENABLED !== "false",
    viralityThreshold: Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : DUAL_REVIEW_POLICY.defaultViralityThreshold,
    highImpactVerdicts: [...DUAL_REVIEW_POLICY.highImpactVerdicts],
    requiredReviewers: 2,
    blindSecondReview: true,
    adjudicatorRequiredOnDisagreement: true,
    evidenceRequiredPerDecision: true,
  };
}

export function requiresDualReview(input: { verdict: string; viralityScore: number }, policy: DualReviewPolicy = resolveDualReviewPolicy()): boolean {
  if (!policy.enabled) return false;
  return policy.highImpactVerdicts.includes(input.verdict.toLowerCase()) && Number(input.viralityScore) >= policy.viralityThreshold;
}

export interface ReviewDecision {
  reviewerId: string;
  verdict: "confirm" | "overturn";
  rationale: string;
  evidenceIds: string[];
  at: string;
}

export interface ReviewAdjudication {
  adjudicatorId: string;
  finalVerdict: "confirm" | "overturn";
  outcome: "upheld" | "overturned";
  rationale: string;
  evidenceIds: string[];
  dissentReviewerIds: string[];
  at: string;
}

export type DualReviewStatus = "not_required" | "awaiting_reviewers" | "awaiting_second_review" | "awaiting_adjudication" | "resolved";

export interface DualReviewRecord {
  version: string;
  reviewId: string;
  caseId: string;
  storyId: string;
  clusterId: string | null;
  originalVerdict: string;
  viralityScore: number;
  status: DualReviewStatus;
  blind: boolean;
  requiredReviewers: number;
  decisions: ReviewDecision[];
  adjudication: ReviewAdjudication | null;
  finalVerdict: "confirm" | "overturn" | null;
  history: { at: string; event: string; actor: string; detail: string }[];
  createdAt: string;
  updatedAt: string;
  provenance: { version: string; rule: string; policy: DualReviewPolicy };
}

export function createDualReviewRecord(input: { caseId: string; storyId: string; clusterId?: string | null; originalVerdict: string; viralityScore: number; now?: Date }, policy: DualReviewPolicy = resolveDualReviewPolicy()): DualReviewRecord {
  const now = (input.now ?? new Date()).toISOString();
  const required = requiresDualReview({ verdict: input.originalVerdict, viralityScore: input.viralityScore }, policy);
  const reviewId = `rev_${hashText64(`${input.caseId}|${input.storyId}|${input.originalVerdict}|${input.viralityScore}`).slice(0, 16)}`;
  return {
    version: DUAL_REVIEW_VERSION,
    reviewId,
    caseId: input.caseId,
    storyId: input.storyId,
    clusterId: input.clusterId ?? null,
    originalVerdict: input.originalVerdict,
    viralityScore: input.viralityScore,
    status: required ? "awaiting_reviewers" : "not_required",
    blind: true,
    requiredReviewers: policy.requiredReviewers,
    decisions: [],
    adjudication: null,
    finalVerdict: null,
    history: [{ at: now, event: required ? "dual_review_created" : "dual_review_not_required", actor: "system", detail: required ? `high-impact ${input.originalVerdict} at virality ${input.viralityScore} >= ${policy.viralityThreshold}` : `verdict ${input.originalVerdict}, virality ${input.viralityScore}` }],
    createdAt: now,
    updatedAt: now,
    provenance: { version: DUAL_REVIEW_VERSION, rule: "false/disputed verdicts above virality threshold require 2 blind independent reviewers; disagreement requires independent adjudicator", policy },
  };
}

/** Reviewer view redacts other reviewers' decisions until both reviews are submitted (blinding). */
export function buildReviewerView(record: DualReviewRecord, reviewerId: string): {
  version: string;
  reviewId: string;
  caseId: string;
  storyId: string;
  originalVerdict: string;
  viralityScore: number;
  status: DualReviewStatus;
  blind: boolean;
  yourDecision: ReviewDecision | null;
  otherDecisions: ReviewDecision[];
  otherDecisionsHiddenByBlinding: boolean;
  canSubmit: boolean;
  adjudication: ReviewAdjudication | null;
  finalVerdict: string | null;
} {
  const own = record.decisions.find((d) => d.reviewerId === reviewerId) ?? null;
  const secondSubmitted = record.decisions.length >= record.requiredReviewers;
  const hidden = record.blind && !secondSubmitted;
  return {
    version: DUAL_REVIEW_VERSION,
    reviewId: record.reviewId,
    caseId: record.caseId,
    storyId: record.storyId,
    originalVerdict: record.originalVerdict,
    viralityScore: record.viralityScore,
    status: record.status,
    blind: record.blind,
    yourDecision: own,
    otherDecisions: hidden ? [] : record.decisions.filter((d) => d.reviewerId !== reviewerId),
    otherDecisionsHiddenByBlinding: hidden && record.decisions.length > 0,
    canSubmit: record.status === "awaiting_reviewers" || (record.status === "awaiting_second_review" && own === null),
    adjudication: record.adjudication,
    finalVerdict: record.finalVerdict,
  };
}

/** Submit first/second independent review decision; enforces evidence, distinct reviewer, blinds second. */
export function submitReviewDecision(
  record: DualReviewRecord,
  input: { reviewerId: string; verdict: "confirm" | "overturn"; rationale: string; evidenceIds: string[]; now?: Date },
  policy: DualReviewPolicy = resolveDualReviewPolicy(),
): { ok: boolean; error: string | null; record: DualReviewRecord } {
  const now = (input.now ?? new Date()).toISOString();
  const reviewerId = input.reviewerId.trim();
  if (record.status === "not_required") return { ok: false, error: "dual_review_not_required", record };
  if (record.status === "resolved" || record.status === "awaiting_adjudication") return { ok: false, error: "review_phase_closed", record };
  if (!reviewerId) return { ok: false, error: "reviewerId_required", record };
  if (record.decisions.some((d) => d.reviewerId === reviewerId)) return { ok: false, error: "duplicate_reviewer_not_independent", record };
  if (!input.rationale?.trim()) return { ok: false, error: "rationale_required", record };
  const evidenceIds = (input.evidenceIds ?? []).map((e) => e.trim()).filter(Boolean);
  if (policy.evidenceRequiredPerDecision && evidenceIds.length === 0) return { ok: false, error: "evidence_required", record };
  if (input.verdict !== "confirm" && input.verdict !== "overturn") return { ok: false, error: "verdict_must_be_confirm_or_overturn", record };
  const next: DualReviewRecord = {
    ...record,
    decisions: [...record.decisions, { reviewerId, verdict: input.verdict, rationale: input.rationale.trim(), evidenceIds: [...new Set(evidenceIds)], at: now }],
    history: record.history.map((h) => ({ ...h })),
    updatedAt: now,
  };
  next.history.push({ at: now, event: "review_decision_submitted", actor: reviewerId, detail: `${input.verdict}; evidence=${evidenceIds.length}` });
  if (next.decisions.length < next.requiredReviewers) {
    next.status = "awaiting_second_review";
  } else {
    const verdicts = new Set(next.decisions.map((d) => d.verdict));
    if (verdicts.size === 1) {
      next.status = "resolved";
      next.finalVerdict = next.decisions[0].verdict;
      next.history.push({ at: now, event: "dual_review_agreed", actor: "system", detail: `both reviewers chose ${next.finalVerdict}` });
    } else {
      next.status = "awaiting_adjudication";
      next.history.push({ at: now, event: "dual_review_disagreement", actor: "system", detail: "reviewers disagreed; independent adjudicator required" });
    }
  }
  return { ok: true, error: null, record: next };
}

/** Independent adjudicator resolves disagreement; records outcome + dissenting reviewers. */
export function adjudicateReview(
  record: DualReviewRecord,
  input: { adjudicatorId: string; finalVerdict: "confirm" | "overturn"; rationale: string; evidenceIds: string[]; now?: Date },
): { ok: boolean; error: string | null; record: DualReviewRecord } {
  const now = (input.now ?? new Date()).toISOString();
  const adjudicatorId = input.adjudicatorId.trim();
  if (record.status !== "awaiting_adjudication") return { ok: false, error: "no_adjudication_pending", record };
  if (!adjudicatorId) return { ok: false, error: "adjudicatorId_required", record };
  if (record.decisions.some((d) => d.reviewerId === adjudicatorId)) return { ok: false, error: "adjudicator_must_be_independent", record };
  if (input.finalVerdict !== "confirm" && input.finalVerdict !== "overturn") return { ok: false, error: "finalVerdict_must_be_confirm_or_overturn", record };
  if (!input.rationale?.trim()) return { ok: false, error: "rationale_required", record };
  const evidenceIds = (input.evidenceIds ?? []).map((e) => e.trim()).filter(Boolean);
  if (evidenceIds.length === 0) return { ok: false, error: "evidence_required", record };
  const dissentReviewerIds = record.decisions.filter((d) => d.verdict !== input.finalVerdict).map((d) => d.reviewerId).sort();
  const adjudication: ReviewAdjudication = {
    adjudicatorId,
    finalVerdict: input.finalVerdict,
    outcome: input.finalVerdict === "confirm" ? "upheld" : "overturned",
    rationale: input.rationale.trim(),
    evidenceIds: [...new Set(evidenceIds)],
    dissentReviewerIds,
    at: now,
  };
  const next: DualReviewRecord = {
    ...record,
    status: "resolved",
    finalVerdict: input.finalVerdict,
    adjudication,
    history: [...record.history, { at: now, event: "adjudication_recorded", actor: adjudicatorId, detail: `${adjudication.outcome}; dissent=${dissentReviewerIds.join(",") || "none"}` }],
    updatedAt: now,
  };
  return { ok: true, error: null, record: next };
}

// ---------------- Legal / defamation risk escalation (PRJ-5724) ----------------

export const LEGAL_ESCALATION_VERSION = "legal-escalation-v1";
export type LegalRiskType = "named_person_allegation" | "court_restriction" | "minor" | "defamation_claim";

export const LEGAL_RELEASE_CRITERIA = [
  "Senior legal editor review completed and recorded with reasons.",
  "Court/anonymity restriction checked against current order; no restricted identifiers present.",
  "Named-person allegation substantiated with primary/authoritative sourcing or redacted to remove allegation linkage.",
  "Minor identity protections verified; no identifying details in headline/excerpt/derived briefs.",
  "Defamation risk assessed against source wording and qualifying context; release decision and redactions audit-logged.",
];

export interface LegalRiskPattern {
  type: LegalRiskType;
  field: "headline" | "excerpt" | "body";
  matched: string;
  excerpt: string;
}

export interface LegalRiskAssessment {
  version: string;
  storyId: string;
  clusterId: string | null;
  riskDetected: boolean;
  riskLevel: "none" | "medium" | "high" | "critical";
  riskTypes: LegalRiskType[];
  patterns: LegalRiskPattern[];
  requiresSeniorReview: boolean;
  requiresRankingHold: boolean;
  temporaryHold: boolean;
  reasons: string[];
  releaseCriteria: string[];
  provenance: { version: string; rule: string; timestamp: string; inputHash: string };
  notes: string[];
}

const LEGAL_PATTERNS: { type: LegalRiskType; re: RegExp }[] = [
  { type: "named_person_allegation", re: /\b(accused of|charged with|arrested on suspicion|allegations? (?:against|of)|allegedly (?:abused|stole|defrauded|assaulted|murdered|attacked)|suspected of|named as suspect)\b/i },
  { type: "named_person_allegation", re: /\b[A-Z][a-z]+\s+[A-Z][a-z]+\s+(?:accused|charged|arrested|allegedly)\b/ },
  { type: "court_restriction", re: /\b(court order|reporting restriction|anonymity order|injunction|contempt of court|legal restriction|section 4\(2\)|cannot be identified|reporting ban)\b/i },
  { type: "minor", re: /\b(child|minor|schoolboy|schoolgirl|under 18|under-18|teenager|teen)\b/i },
  { type: "defamation_claim", re: /\b(defam(?:ation|atory)|libel(?:lous)?|sued for defamation|legal letter)\b/i },
];

/** Detect legal/defamation risk patterns; high/critical risk imposes temporary ranking hold pending senior review. */
export function detectLegalRisk(input: { storyId: string; clusterId?: string | null; headline: string; excerpt?: string | null; body?: string | null; now?: Date }): LegalRiskAssessment {
  const now = (input.now ?? new Date()).toISOString();
  const fields: { field: "headline" | "excerpt" | "body"; text: string }[] = [{ field: "headline", text: input.headline ?? "" }];
  if (input.excerpt) fields.push({ field: "excerpt", text: input.excerpt });
  if (input.body) fields.push({ field: "body", text: input.body });
  const patterns: LegalRiskPattern[] = [];
  for (const { field, text } of fields) {
    for (const p of LEGAL_PATTERNS) {
      const m = p.re.exec(text);
      if (m) patterns.push({ type: p.type, field, matched: m[0], excerpt: text.slice(Math.max(0, m.index - 40), Math.min(text.length, m.index + 80)) });
    }
  }
  const riskTypes = [...new Set(patterns.map((p) => p.type))].sort() as LegalRiskType[];
  const contextText = fields.map((f) => f.text).join(" ").toLowerCase();
  const crimeOrCourtContext = /\b(court|police|arrest|charged|trial|hearing|allegation|abuse|assault|murder|offence|crime)\b/.test(contextText);
  let riskLevel: LegalRiskAssessment["riskLevel"] = "none";
  if (riskTypes.includes("court_restriction")) riskLevel = "critical";
  else if (riskTypes.includes("named_person_allegation") && riskTypes.includes("minor")) riskLevel = "critical";
  else if (riskTypes.includes("named_person_allegation") || (riskTypes.includes("minor") && crimeOrCourtContext)) riskLevel = "high";
  else if (riskTypes.includes("minor") || riskTypes.includes("defamation_claim")) riskLevel = "medium";
  const riskDetected = riskTypes.length > 0;
  const requiresRankingHold = riskLevel === "high" || riskLevel === "critical";
  const reasons = riskTypes.map((t) => {
    if (t === "named_person_allegation") return "Named-person wrongdoing allegation detected";
    if (t === "court_restriction") return "Court/reporting restriction language detected";
    if (t === "minor") return "Minor referenced (identity protection risk)";
    return "Defamation/libel risk language detected";
  });
  return {
    version: LEGAL_ESCALATION_VERSION,
    storyId: input.storyId,
    clusterId: input.clusterId ?? null,
    riskDetected,
    riskLevel,
    riskTypes,
    patterns,
    requiresSeniorReview: riskDetected,
    requiresRankingHold,
    temporaryHold: requiresRankingHold,
    reasons,
    releaseCriteria: LEGAL_RELEASE_CRITERIA,
    provenance: { version: LEGAL_ESCALATION_VERSION, rule: "named-person allegation/court restriction/minor/defamation lexicon; critical/high imposes temporary ranking hold", timestamp: now, inputHash: hashText64(`${input.storyId}|${fields.map((f) => f.text).join("|")}`).slice(0, 16) },
    notes: ["Legal-risk stories are held from ranking pending senior review; provisional flags, not legal findings.", "Release decisions require reasons and are audit-logged."],
  };
}

export interface LegalHoldRecord {
  version: string;
  holdId: string;
  storyId: string;
  status: "held_pending_legal_review" | "released" | "released_with_redaction";
  assessment: LegalRiskAssessment;
  createdAt: string;
  updatedAt: string;
  history: { at: string; event: string; actor: string; reason: string; decision?: string }[];
}

export function applyLegalRankingHold(input: { assessment: LegalRiskAssessment; rankingItems: { id: string; score: number; [k: string]: unknown }[]; now?: Date }): {
  held: boolean;
  hold: LegalHoldRecord | null;
  rankingItems: { id: string; score: number; [k: string]: unknown }[];
  removedIds: string[];
} {
  const now = (input.now ?? new Date()).toISOString();
  if (!input.assessment.temporaryHold) {
    return { held: false, hold: null, rankingItems: input.rankingItems, removedIds: [] };
  }
  const holdId = `legalhold_${hashText64(`${input.assessment.storyId}|${input.assessment.riskLevel}|${now.slice(0, 10)}`).slice(0, 16)}`;
  const hold: LegalHoldRecord = {
    version: LEGAL_ESCALATION_VERSION,
    holdId,
    storyId: input.assessment.storyId,
    status: "held_pending_legal_review",
    assessment: input.assessment,
    createdAt: now,
    updatedAt: now,
    history: [{ at: now, event: "ranking_hold_applied", actor: "system", reason: input.assessment.reasons.join("; ") || `risk level ${input.assessment.riskLevel}` }],
  };
  const removed = input.rankingItems.filter((i) => i.id === input.assessment.storyId).map((i) => i.id);
  return { held: true, hold, rankingItems: input.rankingItems.filter((i) => i.id !== input.assessment.storyId), removedIds: removed };
}

/** Release/maintain/redact/escalate a legal hold with mandatory reviewer+reason audit entry. */
export function decideLegalHold(hold: LegalHoldRecord, input: { reviewer: string; decision: "release" | "maintain_hold" | "redact" | "escalate_counsel"; reason: string; now?: Date }): { ok: boolean; error: string | null; hold: LegalHoldRecord; audit: { version: string; holdId: string; storyId: string; reviewer: string; decision: string; reason: string; status: string; reviewedAt: string; releaseCriteria: string[] } | null } {
  const now = (input.now ?? new Date()).toISOString();
  const reviewer = input.reviewer.trim();
  const reason = input.reason.trim();
  if (!reviewer) return { ok: false, error: "reviewer_required", hold, audit: null };
  if (reason.length < 5) return { ok: false, error: "reason_required", hold, audit: null };
  const status: LegalHoldRecord["status"] = input.decision === "release" ? "released" : input.decision === "redact" ? "released_with_redaction" : "held_pending_legal_review";
  const next: LegalHoldRecord = {
    ...hold,
    status,
    updatedAt: now,
    history: [...hold.history, { at: now, event: "legal_hold_decision", actor: reviewer, reason, decision: input.decision }],
  };
  return { ok: true, error: null, hold: next, audit: { version: LEGAL_ESCALATION_VERSION, holdId: hold.holdId, storyId: hold.storyId, reviewer, decision: input.decision, reason, status, reviewedAt: now, releaseCriteria: [...LEGAL_RELEASE_CRITERIA] } };
}
