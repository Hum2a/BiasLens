/** Transparent, versioned source reliability tiering (PRJ-5709). */

export const SOURCE_RELIABILITY_VERSION = "source-reliability-v1";
export const SOURCE_RELIABILITY_REVIEW_DAYS = 180;

export interface ReliabilityCriterionDefinition {
  id: "ownership_transparency" | "corrections_practice" | "fact_check_record" | "original_reporting";
  label: string;
  weight: number;
  description: string;
}

export const SOURCE_RELIABILITY_CRITERIA: ReliabilityCriterionDefinition[] = [
  { id: "ownership_transparency", label: "Ownership transparency", weight: 0.3, description: "Clarity and public traceability of ownership, funding and governance." },
  { id: "corrections_practice", label: "Corrections practice", weight: 0.25, description: "Visible corrections/retractions policy and responsiveness to error reports." },
  { id: "fact_check_record", label: "Fact-check record", weight: 0.25, description: "Track record of verifiable reporting and corrections/fact-check outcomes." },
  { id: "original_reporting", label: "Original reporting", weight: 0.2, description: "Proportion of original reporting vs aggregation/syndication (wire copy not counted as corroboration)." },
];

export const RELIABILITY_TIER_LABELS: Record<1 | 2 | 3 | 4 | 5, string> = {
  1: "Tier 1 — high transparency / low provisional risk",
  2: "Tier 2 — good transparency",
  3: "Tier 3 — mixed / provisional",
  4: "Tier 4 — limited transparency",
  5: "Tier 5 — opaque / high provisional risk",
};

export interface SourceReliabilityCriterion {
  id: ReliabilityCriterionDefinition["id"];
  label: string;
  weight: number;
  score: number;
  weighted: number;
  notes: string;
}

export interface SourceReliabilityTier {
  version: string;
  sourceId: string;
  tier: 1 | 2 | 3 | 4 | 5;
  tierLabel: string;
  score: number;
  provisional: boolean;
  criteria: SourceReliabilityCriterion[];
  review: { reviewedAt: string; nextReviewDueAt: string; reviewCadenceDays: number };
  appeal: { path: string; endpoint: string; method: string; note: string };
  provenance: {
    ruleVersion: string;
    inputs: { publisherId: string; trustTier: number; ownershipType: string; ownership: string; hasNotes: boolean };
    generatedAt: string;
    confidence: number;
  };
  notes: string[];
}

const OWNERSHIP_ADJUSTMENTS: Record<string, number> = {
  public: 5,
  public_broadcaster: 5,
  international_org: 5,
  nonprofit: 5,
  cooperative: 5,
  trust: 5,
  independent: 5,
  commercial: 0,
  private: 0,
  aggregator: -5,
  state_funded: -5,
  state_media: -25,
  unknown: -15,
};

function clampScore(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)));
}

export function tierForReliabilityScore(score: number): 1 | 2 | 3 | 4 | 5 {
  if (score >= 85) return 1;
  if (score >= 70) return 2;
  if (score >= 50) return 3;
  if (score >= 30) return 4;
  return 5;
}

/**
 * Compute a documented, explainable source reliability tier with provenance.
 * Provisional v1 inputs derive from the registry trustTier + ownership type until licensed external
 * assessments are stored; deterministic/idempotent and safe to re-run on backfill.
 */
export function computeSourceReliability(
  publisher: { id: string; name?: string; ownership?: string; ownershipType?: string; trustTier?: number; notes?: string | null },
  opts: { now?: Date; reviewedAt?: Date | string | null; confidence?: number } = {},
): SourceReliabilityTier {
  const now = opts.now ?? new Date();
  const trustTier = Math.max(1, Math.min(5, Number(publisher.trustTier ?? 3) || 3));
  const ownershipType = String(publisher.ownershipType ?? "unknown").toLowerCase();
  const base = 100 - (trustTier - 1) * 20;
  const ownershipAdj = OWNERSHIP_ADJUSTMENTS[ownershipType] ?? -10;
  const ownershipScore = clampScore(base + ownershipAdj);
  const correctionsScore = clampScore(base - 5);
  const factCheckScore = clampScore(base);
  const originalAdj = ownershipType === "aggregator" ? -25 : ownershipType === "state_media" ? -10 : 5;
  const originalScore = clampScore(base + originalAdj);
  const scoreByCriterion: Record<ReliabilityCriterionDefinition["id"], { score: number; notes: string }> = {
    ownership_transparency: { score: ownershipScore, notes: `Provisional from ownershipType=${ownershipType} and registry trustTier=${trustTier}.` },
    corrections_practice: { score: correctionsScore, notes: "Provisional until correction-response records are reviewed; appeal/correction process applies." },
    fact_check_record: { score: factCheckScore, notes: "Provisional; external fact-check/rater licence not yet stored." },
    original_reporting: { score: originalScore, notes: ownershipType === "aggregator" ? "Aggregator penalty applied; syndicated copies do not count as corroboration." : "Provisional original-reporting allowance; syndication handled separately." },
  };
  const criteria: SourceReliabilityCriterion[] = SOURCE_RELIABILITY_CRITERIA.map((c) => {
    const v = scoreByCriterion[c.id];
    return { id: c.id, label: c.label, weight: c.weight, score: v.score, weighted: Math.round(v.score * c.weight * 100) / 100, notes: v.notes };
  });
  const totalWeight = SOURCE_RELIABILITY_CRITERIA.reduce((s, c) => s + c.weight, 0) || 1;
  const score = clampScore(criteria.reduce((s, c) => s + c.score * c.weight, 0) / totalWeight);
  const tier = tierForReliabilityScore(score);
  const reviewedMs = opts.reviewedAt instanceof Date ? opts.reviewedAt.getTime() : typeof opts.reviewedAt === "string" && Number.isFinite(Date.parse(opts.reviewedAt)) ? Date.parse(opts.reviewedAt) : now.getTime();
  return {
    version: SOURCE_RELIABILITY_VERSION,
    sourceId: publisher.id,
    tier,
    tierLabel: RELIABILITY_TIER_LABELS[tier],
    score,
    provisional: opts.confidence === undefined ? true : opts.confidence < 0.7,
    criteria,
    review: {
      reviewedAt: new Date(reviewedMs).toISOString(),
      nextReviewDueAt: new Date(reviewedMs + SOURCE_RELIABILITY_REVIEW_DAYS * 86_400_000).toISOString(),
      reviewCadenceDays: SOURCE_RELIABILITY_REVIEW_DAYS,
    },
    appeal: {
      path: "docs/legal/OUTLET_APPEALS.md",
      endpoint: "POST /api/v1/outlet-appeals",
      method: "POST",
      note: "Outlets can appeal reliability/bias labels with verified contact and evidence; SLA and label history are recorded.",
    },
    provenance: {
      ruleVersion: SOURCE_RELIABILITY_VERSION,
      inputs: {
        publisherId: publisher.id,
        trustTier,
        ownershipType,
        ownership: String(publisher.ownership ?? "unknown"),
        hasNotes: Boolean(publisher.notes && String(publisher.notes).trim()),
      },
      generatedAt: now.toISOString(),
      confidence: opts.confidence ?? 0.35,
    },
    notes: [
      "Provisional explainable tier, not a verdict on journalism quality or truth; appealable and re-runnable/idempotent.",
      "Criteria: ownership transparency (30%), corrections practice (25%), fact-check record (25%), original reporting (20%).",
      "Replaces opaque trust weighting only as a disclosed feature; ranking falls back to existing authority/trustTier when unavailable.",
    ],
  };
}

export function buildSourceReliabilityMap(
  publishers: { id: string; name?: string; ownership?: string; ownershipType?: string; trustTier?: number; notes?: string | null }[],
  opts: { now?: Date; reviewedAt?: Date | string | null } = {},
): Record<string, SourceReliabilityTier> {
  const out: Record<string, SourceReliabilityTier> = {};
  for (const p of [...publishers].sort((a, b) => a.id.localeCompare(b.id))) out[p.id] = computeSourceReliability(p, opts);
  return out;
}
