/**
 * Rumour lifecycle state machine, correction/retraction detection + downstream propagation,
 * and fringe/conspiracy claim handling policy (PRJ-5671, PRJ-5677, PRJ-5676).
 * Deterministic/offline; transitions and alerts are timestamped with triggering evidence.
 */
import { hashText64 } from "./memeDedupe";

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

// ---------------- Rumour lifecycle (PRJ-5671) ----------------

export const RUMOUR_LIFECYCLE_VERSION = "rumour-lifecycle-v1";
export type RumourState = "rumour" | "corroborated" | "contested" | "debunked";
export const RUMOUR_STATES: RumourState[] = ["rumour", "corroborated", "contested", "debunked"];
export type RumourEvidenceKind = "corroboration" | "contradiction" | "fact_check" | "primary" | "debunk";
export type RumourEvidenceSourceClass = "fact_checker" | "primary_source" | "publisher" | "social";

export interface RumourEvidence {
  evidenceId: string;
  kind: RumourEvidenceKind;
  sourceClass: RumourEvidenceSourceClass;
  sourceId: string;
  at: string;
  verdict?: "supported" | "false" | "disputed" | "unverified" | null;
  note?: string;
}

export interface RumourHistoryEvent {
  state: RumourState;
  at: string;
  rule: string;
  triggeringEvidenceIds: string[];
}

export interface RumourRecord {
  version: string;
  rumourId: string;
  clusterId: string;
  claim: string;
  state: RumourState;
  createdAt: string;
  updatedAt: string;
  history: RumourHistoryEvent[];
  evidenceIds: string[];
  evidence: RumourEvidence[];
  blockedTransitions: { attempted: RumourState; reason: string; at: string; evidenceIds: string[] }[];
  provenance: { version: string; rule: string };
}

export function createRumourRecord(input: { rumourId?: string; clusterId: string; claim: string; at?: Date }): RumourRecord {
  const at = (input.at ?? new Date()).toISOString();
  const claim = input.claim.trim();
  if (!claim) throw new Error("claim is required");
  const clusterId = input.clusterId.trim();
  if (!clusterId) throw new Error("clusterId is required");
  const rumourId = input.rumourId?.trim() || `rum_${hashText64(`${clusterId}|${claim}`).slice(0, 16)}`;
  return {
    version: RUMOUR_LIFECYCLE_VERSION,
    rumourId,
    clusterId,
    claim,
    state: "rumour",
    createdAt: at,
    updatedAt: at,
    history: [{ state: "rumour", at, rule: "initial_state", triggeringEvidenceIds: [] }],
    evidenceIds: [],
    evidence: [],
    blockedTransitions: [],
    provenance: { version: RUMOUR_LIFECYCLE_VERSION, rule: "rumour->corroborated/contested/debunked; debunked requires fact-check or primary evidence" },
  };
}

export function validateRumourTransition(from: RumourState, to: RumourState, evidence: RumourEvidence[]): { ok: boolean; reason: string | null } {
  if (from === to) return { ok: true, reason: null };
  if (from === "debunked") return { ok: false, reason: "debunked_is_terminal" };
  if (to === "debunked") {
    const strongDebunk = evidence.some((e) => e.verdict === "false" && (e.kind === "fact_check" || e.kind === "primary" || (e.kind === "debunk" && (e.sourceClass === "fact_checker" || e.sourceClass === "primary_source"))));
    return strongDebunk
      ? { ok: true, reason: null }
      : { ok: false, reason: "debunk_requires_fact_check_or_primary_evidence" };
  }
  if (to === "corroborated" || to === "contested") return { ok: true, reason: null };
  if (to === "rumour") return { ok: true, reason: null };
  return { ok: false, reason: "unknown_transition" };
}

/** Advance rumour state from evidence; idempotent by evidenceId and timestamped with triggering evidence. */
export function advanceRumourState(record: RumourRecord, evidence: RumourEvidence[], now: Date = new Date()): RumourRecord {
  const at = now.toISOString();
  const fresh = evidence.filter((e) => e && e.evidenceId && !record.evidenceIds.includes(e.evidenceId));
  const next: RumourRecord = {
    ...record,
    history: record.history.map((h) => ({ ...h })),
    evidenceIds: [...record.evidenceIds],
    evidence: (record.evidence ?? []).map((e) => ({ ...e })),
    blockedTransitions: record.blockedTransitions.map((b) => ({ ...b })),
  };
  if (fresh.length === 0) return next;
  next.evidenceIds.push(...fresh.map((e) => e.evidenceId));
  next.evidence.push(...fresh.map((e) => ({ ...e })));
  if (record.state === "debunked") return next;
  const allEvidence = next.evidence;
  const strongDebunk = allEvidence.filter((e) => e.verdict === "false" && ((e.kind === "fact_check" && e.sourceClass === "fact_checker") || (e.kind === "primary" && e.sourceClass === "primary_source") || (e.kind === "debunk" && (e.sourceClass === "fact_checker" || e.sourceClass === "primary_source"))));
  const unsupportedDebunk = fresh.filter((e) => e.verdict === "false" && !strongDebunk.some((s) => s.evidenceId === e.evidenceId));
  for (const e of unsupportedDebunk) {
    if (!next.blockedTransitions.some((b) => b.evidenceIds.includes(e.evidenceId))) next.blockedTransitions.push({ attempted: "debunked", reason: "debunk_requires_fact_check_or_primary_evidence", at, evidenceIds: [e.evidenceId] });
  }
  const supporting = allEvidence.filter((e) => e.kind === "corroboration" || (e.kind === "primary" && e.verdict !== "false" && e.verdict !== "disputed"));
  const distinctSupportSources = new Set(supporting.map((e) => e.sourceId));
  const strongSupportPrimary = supporting.some((e) => e.kind === "primary" && (e.verdict === "supported" || !e.verdict));
  const contradicting = allEvidence.filter((e) => e.kind === "contradiction" || e.verdict === "disputed" || (e.verdict === "false" && strongDebunk.some((s) => s.evidenceId === e.evidenceId)));
  const supportThresholdMet = strongSupportPrimary || distinctSupportSources.size >= 2;
  let target: RumourState = record.state;
  let rule = "evidence_insufficient_no_transition";
  let triggers: string[] = [];
  if (strongDebunk.length > 0) {
    target = "debunked";
    rule = "fact_check_or_primary_debunk";
    triggers = strongDebunk.map((e) => e.evidenceId);
  } else if (supportThresholdMet && contradicting.length > 0 && !strongSupportPrimary) {
    target = "contested";
    rule = "support_and_contradiction_conflict";
    triggers = allEvidence.map((e) => e.evidenceId);
  } else if (supportThresholdMet) {
    target = "corroborated";
    rule = strongSupportPrimary ? "primary_source_supports" : "two_independent_corroborations";
    triggers = supporting.map((e) => e.evidenceId);
  } else if (contradicting.length > 0) {
    target = record.state === "corroborated" ? "contested" : "contested";
    rule = "contradiction_or_disputed_fact_check";
    triggers = contradicting.map((e) => e.evidenceId);
  }
  if (target !== record.state) {
    next.state = target;
    next.history.push({ state: target, at, rule, triggeringEvidenceIds: triggers });
  }
  next.updatedAt = at;
  return next;
}

// ---------------- Correction / retraction detection & propagation (PRJ-5677) ----------------

export const CORRECTION_PROPAGATION_VERSION = "correction-propagation-v1";

export interface CorrectionDetectionInput {
  sourceId: string;
  storyId: string;
  clusterId: string;
  headline: string;
  excerpt?: string | null;
  body?: string | null;
  previousHeadline?: string | null;
  observedAt?: Date;
  articleUrl?: string | null;
}

export interface CorrectionDetection {
  version: string;
  detected: boolean;
  type: "correction" | "retraction" | null;
  severity: "minor" | "major" | "critical" | null;
  confidence: number;
  reasons: string[];
  matchedFields: string[];
  noticeText: string | null;
  sourceId: string;
  storyId: string;
  clusterId: string;
  observedAt: string;
  provenance: { version: string; rule: string; inputHash: string };
}

const RETRACTION_RE = /\b(retract(?:ed|ion|s)?|withdrawn|removed pending review|unpublish(?:ed)?)\b/i;
const CORRECTION_RE = /\b(correction(?:s)?|corrected|clarification|updated(?: headline)?|editor'?s note|an earlier version|amended)\b/i;

export function detectCorrectionNotice(input: CorrectionDetectionInput): CorrectionDetection {
  const observedAt = (input.observedAt ?? new Date()).toISOString();
  const fields: { field: string; text: string }[] = [
    { field: "headline", text: input.headline ?? "" },
    ...(input.excerpt ? [{ field: "excerpt", text: input.excerpt }] : []),
    ...(input.body ? [{ field: "body", text: input.body }] : []),
  ];
  const reasons: string[] = [];
  const matchedFields: string[] = [];
  let type: CorrectionDetection["type"] = null;
  let severity: CorrectionDetection["severity"] = null;
  let confidence = 0;
  let noticeText: string | null = null;
  for (const { field, text } of fields) {
    if (RETRACTION_RE.test(text)) {
      type = "retraction";
      severity = "critical";
      confidence = 0.95;
      reasons.push(`retraction_notice:${field}`);
      matchedFields.push(field);
      noticeText = text.slice(0, 240);
      break;
    }
  }
  if (type === null) {
    for (const { field, text } of fields) {
      if (CORRECTION_RE.test(text)) {
        type = "correction";
        const m = text.match(CORRECTION_RE);
        severity = m && /^correction|corrected|clarification|amended/i.test(m[0]) ? "major" : "minor";
        confidence = /editor'?s note|correction|corrected|clarification|amended/i.test(text) ? 0.88 : 0.75;
        reasons.push(`correction_notice:${field}`);
        matchedFields.push(field);
        noticeText = text.slice(0, 240);
        break;
      }
    }
  }
  if (type === null && input.previousHeadline && input.previousHeadline.trim() !== (input.headline ?? "").trim()) {
    type = "correction";
    severity = "minor";
    confidence = 0.7;
    reasons.push("headline_changed");
    matchedFields.push("headline");
  }
  return {
    version: CORRECTION_PROPAGATION_VERSION,
    detected: type !== null,
    type,
    severity,
    confidence,
    reasons,
    matchedFields: [...new Set(matchedFields)],
    noticeText,
    sourceId: input.sourceId,
    storyId: input.storyId,
    clusterId: input.clusterId,
    observedAt,
    provenance: { version: CORRECTION_PROPAGATION_VERSION, rule: "retraction > correction notice/updated headline detection across headline/excerpt/body", inputHash: hashText64(`${input.sourceId}|${input.storyId}|${input.clusterId}|${input.headline}`).slice(0, 16) },
  };
}

export interface MemeDraftTarget {
  memeId: string;
  storyId?: string | null;
  clusterId?: string | null;
  claimId?: string | null;
  status: "draft" | "scheduled" | "posted" | "failed";
  scheduledAt?: string | null;
}

export interface CorrectionPropagation {
  version: string;
  propagationId: string;
  idempotencyKey: string;
  detection: CorrectionDetection;
  createdAt: string;
  targets: { clusterId: string; storyIds: string[]; claimIds: string[]; summaryIds: string[]; memeIds: string[] };
  flags: { cluster: boolean; stories: string[]; claims: string[]; summaries: string[]; memes: string[]; allDownstreamFlagged: boolean };
  alerts: { code: "retracted_claim_blocks_scheduled_meme" | "correction_requires_meme_review"; severity: "critical" | "warning"; blocking: boolean; memeId: string; claimId: string | null; message: string; action: string }[];
  provenance: { version: string; rule: string };
}

/** Propagate a correction/retraction across cluster, stories, claims, summaries and meme drafts. */
export function propagateCorrection(input: {
  detection: CorrectionDetection;
  storyIds?: string[];
  claimIds?: string[];
  summaryIds?: string[];
  memeDrafts?: MemeDraftTarget[];
  now?: Date;
}): CorrectionPropagation {
  const now = (input.now ?? new Date()).toISOString();
  const d = input.detection;
  const storyIds = [...new Set([d.storyId, ...(input.storyIds ?? [])].filter(Boolean))].sort();
  const claimIds = [...new Set(input.claimIds ?? [])].sort();
  const summaryIds = [...new Set(input.summaryIds ?? [])].sort();
  const memes = input.memeDrafts ?? [];
  const matchedMemes = memes.filter((m) => m.storyId === d.storyId || m.clusterId === d.clusterId || (m.claimId && claimIds.includes(m.claimId)));
  const memeIds = matchedMemes.map((m) => m.memeId).sort();
  const alerts: CorrectionPropagation["alerts"] = [];
  if (d.detected) {
    for (const m of matchedMemes) {
      if (m.status === "scheduled" && d.type === "retraction") {
        alerts.push({ code: "retracted_claim_blocks_scheduled_meme", severity: "critical", blocking: true, memeId: m.memeId, claimId: m.claimId ?? null, message: `Scheduled meme ${m.memeId} references retracted content (${d.storyId}); publication blocked pending review.`, action: "halt_publication_and_notify_owner" });
      } else if (m.status === "scheduled" || m.status === "draft") {
        alerts.push({ code: "correction_requires_meme_review", severity: "warning", blocking: false, memeId: m.memeId, claimId: m.claimId ?? null, message: `Meme ${m.memeId} references corrected content (${d.storyId}); review before publishing.`, action: "review_and_revalidate_caption" });
      }
    }
  }
  const idempotencyKey = `corr:${d.sourceId}:${d.storyId}:${d.clusterId}:${d.type ?? "none"}:${d.observedAt}`;
  const allExpected = [d.clusterId, ...storyIds, ...claimIds, ...summaryIds, ...memeIds];
  return {
    version: CORRECTION_PROPAGATION_VERSION,
    propagationId: `prop_${hashText64(idempotencyKey).slice(0, 16)}`,
    idempotencyKey,
    detection: d,
    createdAt: now,
    targets: { clusterId: d.clusterId, storyIds, claimIds, summaryIds, memeIds },
    flags: { cluster: d.detected, stories: d.detected ? storyIds : [], claims: d.detected ? claimIds : [], summaries: d.detected ? summaryIds : [], memes: d.detected ? memeIds : [], allDownstreamFlagged: d.detected && allExpected.length > 0 },
    alerts,
    provenance: { version: CORRECTION_PROPAGATION_VERSION, rule: "detect correction/retraction -> flag cluster/stories/claims/summaries/meme drafts in one cycle; scheduled retraction references raise blocking alert" },
  };
}

export function applyCorrectionPropagation(existing: CorrectionPropagation[], next: CorrectionPropagation): { created: boolean; duplicate: boolean; propagation: CorrectionPropagation; all: CorrectionPropagation[] } {
  const prior = existing.find((p) => p.idempotencyKey === next.idempotencyKey);
  if (prior) return { created: false, duplicate: true, propagation: prior, all: existing };
  return { created: true, duplicate: false, propagation: next, all: [...existing, next] };
}

// ---------------- Fringe / conspiracy claim policy (PRJ-5676) ----------------

export const FRINGE_POLICY_VERSION = "fringe-policy-v1";
export const FRINGE_CLAIM_TERMS = [
  "false flag", "crisis actor", "crisis actors", "chemtrails", "mind control", "plandemic", "lizard people", "lizard overlords",
  "moon landing staged", "moon landing hoax", "flat earth", "microchip vaccine", "vaccines contain microchips", "5g causes", "5g mind control",
  "secret cabal", "globalist plot", "reptilian", "hollow earth", "staged shooting", "faked moon", "population control chip",
];

export const FRINGE_CLAIM_POLICY = {
  version: FRINGE_POLICY_VERSION,
  handling: { labelRequired: true, deprioritiseInRanking: true, requireContextInBundle: true, neverClaimWithoutVerdict: true },
  debunkingException: { enabled: true, treatment: "allow_with_verdict_and_clear_debunking_context", exemptFromPenalty: true },
  examples: {
    fringe: "Claims the moon landing was staged; show fringe_claim label, pair with verdict, deprioritise.",
    debunking: "Article debunking a 5G claim: allowed with verdict/evidence, no penalty, still labelled as debunking context.",
  },
  notes: ["Fringe claims are never presented without a paired verdict; missing verdict withholds claim display in bundle.", "Exceptions apply only to clearly debunking content."],
};

export interface FringeClaimAssessment {
  version: string;
  claimId: string;
  text: string;
  fringe: boolean;
  signals: string[];
  confidence: number;
  exceptionApplied: boolean;
  exception: "debunking_content" | null;
  label: "fringe_claim" | "debunking_context" | null;
  requiresVerdict: boolean;
  hasVerdict: boolean;
  verdict: string | null;
  rankPenalty: number;
  deprioritise: boolean;
  bundlePolicy: { mustPairWithVerdict: boolean; display: "claim_with_verdict" | "withheld_until_verdict" | "not_fringe"; warning: string | null };
  provenance: { version: string; rule: string; inputHash: string };
}

export function assessFringeClaim(input: { claimId: string; text: string; verdict?: string | null; factCheckCategory?: string | null; isDebunkingContent?: boolean }): FringeClaimAssessment {
  const lower = String(input.text ?? "").toLowerCase();
  const signals = FRINGE_CLAIM_TERMS.filter((t) => lower.includes(t));
  const fringe = signals.length > 0;
  const confidence = fringe ? round4(clamp(0.6 + 0.15 * signals.length, 0, 0.95)) : 0.9;
  const exception = fringe && input.isDebunkingContent === true;
  const verdict = input.verdict?.trim() || input.factCheckCategory?.trim() || null;
  const hasVerdict = Boolean(verdict);
  const policyApplied = fringe && !exception;
  return {
    version: FRINGE_POLICY_VERSION,
    claimId: input.claimId,
    text: input.text,
    fringe,
    signals,
    confidence,
    exceptionApplied: exception,
    exception: exception ? "debunking_content" : null,
    label: exception ? "debunking_context" : fringe ? "fringe_claim" : null,
    requiresVerdict: policyApplied,
    hasVerdict,
    verdict,
    rankPenalty: policyApplied ? 35 : 0,
    deprioritise: policyApplied,
    bundlePolicy: {
      mustPairWithVerdict: policyApplied,
      display: !policyApplied ? "not_fringe" : hasVerdict ? "claim_with_verdict" : "withheld_until_verdict",
      warning: policyApplied && !hasVerdict ? "missing_verdict_fringe_claim_withheld" : null,
    },
    provenance: { version: FRINGE_POLICY_VERSION, rule: "lexicon fringe detection; debunking exception exempt; penalty 35 + verdict pairing/withhold; never present without verdict", inputHash: hashText64(`${input.claimId}|${lower}`).slice(0, 16) },
  };
}

export interface FringeRankItem {
  id: string;
  baseScore: number;
  text: string;
  verdict?: string | null;
  factCheckCategory?: string | null;
  isDebunkingContent?: boolean;
  claimId?: string;
  clusterId?: string | null;
}

/** Apply fringe deprioritisation to ranking candidates and produce audit trail. */
export function rankWithFringePolicy(items: FringeRankItem[], opts: { penalty?: number } = {}): {
  version: string;
  items: { id: string; baseScore: number; adjustedScore: number; rank: number; fringe: boolean; deprioritised: boolean; exceptionApplied: boolean; label: string | null; verdictPaired: boolean; display: string; signals: string[] }[];
  notes: string[];
} {
  const penalty = Number.isFinite(Number(opts.penalty)) ? Math.max(0, Number(opts.penalty)) : 35;
  const assessed = items.map((it) => {
    const a = assessFringeClaim({ claimId: it.claimId ?? it.id, text: it.text, verdict: it.verdict, factCheckCategory: it.factCheckCategory, isDebunkingContent: it.isDebunkingContent });
    const appliedPenalty = a.fringe && !a.exceptionApplied ? penalty : 0;
    return { item: it, assessment: a, adjustedScore: round4((Number(it.baseScore) || 0) - appliedPenalty) };
  });
  const sorted = assessed.slice().sort((x, y) => y.adjustedScore - x.adjustedScore || x.item.id.localeCompare(y.item.id));
  return {
    version: FRINGE_POLICY_VERSION,
    items: sorted.map((x, i) => ({ id: x.item.id, baseScore: x.item.baseScore, adjustedScore: x.adjustedScore, rank: i + 1, fringe: x.assessment.fringe, deprioritised: x.assessment.deprioritise, exceptionApplied: x.assessment.exceptionApplied, label: x.assessment.label, verdictPaired: x.assessment.hasVerdict || !x.assessment.requiresVerdict, display: x.assessment.bundlePolicy.display, signals: x.assessment.signals })),
    notes: ["Fringe claims with no debunking exception receive the configured deprioritisation penalty and must be paired with a verdict in the bundle."],
  };
}

/** Bundle view always pairs fringe claims with verdict or withholds them. */
export function buildFringeBundleView(claims: { claimId: string; text: string; verdict?: string | null; factCheckCategory?: string | null; isDebunkingContent?: boolean }[], now: Date = new Date()): {
  version: string;
  generatedAt: string;
  items: { claimId: string; label: string | null; display: string; claimText: string | null; verdict: string | null; withheld: boolean; warning: string | null; exceptionApplied: boolean; signals: string[] }[];
  notes: string[];
} {
  return {
    version: FRINGE_POLICY_VERSION,
    generatedAt: now.toISOString(),
    items: claims.map((c) => {
      const a = assessFringeClaim(c);
      const withheld = a.bundlePolicy.display === "withheld_until_verdict";
      return { claimId: c.claimId, label: a.label, display: a.bundlePolicy.display, claimText: withheld ? null : c.text, verdict: a.verdict, withheld, warning: a.bundlePolicy.warning, exceptionApplied: a.exceptionApplied, signals: a.signals };
    }),
    notes: ["Bundle pairs every fringe claim with its verdict; claims without verdicts are withheld until a verdict exists."],
  };
}
