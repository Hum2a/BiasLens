/** Verdict taxonomy: supported, disputed, false, unverified, missing_context (+ corrections/satire) (PRJ-5667). */
export const VERDICT_TAXONOMY_VERSION = "verdict-taxonomy-v1";

export const VERDICT_CATEGORIES = ["supported", "disputed", "false", "unverified", "missing_context", "corrected", "retracted", "satire"] as const;
export type VerdictCategory = (typeof VERDICT_CATEGORIES)[number];

export interface VerdictDefinition {
  id: VerdictCategory;
  label: string;
  displayWording: string;
  criteria: string;
  requiredEvidence: string[];
  reReviewAfterDays: number | null;
  firstClass: boolean;
}

export const VERDICT_TAXONOMY: Record<VerdictCategory, VerdictDefinition> = {
  supported: {
    id: "supported",
    label: "Supported",
    displayWording: "Supported by independent corroboration",
    criteria: "At least two independent origins (different syndication group and ownership group) report the claim and no uncertainty flags or corrections apply.",
    requiredEvidence: ["independent origins list (≥2 credits)", "primary evidence links", "risk notes empty of uncertainty flags"],
    reReviewAfterDays: 30,
    firstClass: true,
  },
  disputed: {
    id: "disputed",
    label: "Disputed",
    displayWording: "Disputed / uncertain — verify before sharing",
    criteria: "An uncertainty risk flag fired (defamation/legal allegation, election integrity, health misinformation, prompt injection) or credible outlets conflict.",
    requiredEvidence: ["fired risk flag terms", "primary evidence", "stance split or conflict note"],
    reReviewAfterDays: 7,
    firstClass: true,
  },
  false: {
    id: "false",
    label: "False",
    displayWording: "Labelled false by editorial/fact-check review",
    criteria: "Editorial/fact-check review records the claim as false with a reason; never assigned automatically from cues alone.",
    requiredEvidence: ["override/fact-check record with author + reason", "source link to correction/fact-check"],
    reReviewAfterDays: 90,
    firstClass: true,
  },
  unverified: {
    id: "unverified",
    label: "Unverified",
    displayWording: "Unverified — not enough independent corroboration yet",
    criteria: "Only one independent origin (single source or one syndication group) covers the claim; not a failure, just insufficient corroboration.",
    requiredEvidence: ["origin list showing one independent credit", "primary evidence link"],
    reReviewAfterDays: 3,
    firstClass: true,
  },
  missing_context: {
    id: "missing_context",
    label: "Missing context",
    displayWording: "Missing context — headline omits key facts or caveats",
    criteria: "Editorial review or metadata shows essential context is absent (no excerpt/background, incomplete figures, omitted time period); first-class verdict, not a failure.",
    requiredEvidence: ["note describing the missing context", "primary evidence / headline link"],
    reReviewAfterDays: 14,
    firstClass: true,
  },
  corrected: {
    id: "corrected",
    label: "Corrected",
    displayWording: "Corrected — publisher issued a correction or update",
    criteria: "A correction record exists for the source/cluster.",
    requiredEvidence: ["correction record link", "corrected/current headline"],
    reReviewAfterDays: 7,
    firstClass: false,
  },
  retracted: {
    id: "retracted",
    label: "Retracted",
    displayWording: "Retracted — publisher withdrew the headline",
    criteria: "A retraction record exists for the source/cluster.",
    requiredEvidence: ["retraction record link", "publisher notice URL"],
    reReviewAfterDays: null,
    firstClass: false,
  },
  satire: {
    id: "satire",
    label: "Satire / parody",
    displayWording: "Satire / parody — not a factual claim",
    criteria: "Satire source registry or article classifier flags the story; excluded from factual corroboration.",
    requiredEvidence: ["satire classifier evidence (source or cues)", "primary evidence link"],
    reReviewAfterDays: 180,
    firstClass: false,
  },
};

const STATUS_TO_CATEGORY: Record<string, VerdictCategory> = {
  corroborated: "supported",
  supported: "supported",
  disputed: "disputed",
  false: "false",
  unverified: "unverified",
  single_source: "unverified",
  missing_context: "missing_context",
  corrected: "corrected",
  retracted: "retracted",
  satire: "satire",
};

/** Map an internal evidence-pack verdict status to exactly one taxonomy category. */
export function taxonomyCategoryForStatus(status: string): VerdictCategory {
  return STATUS_TO_CATEGORY[status] ?? "unverified";
}

/** Build the taxonomy annotation shown in evidence packs. */
export function verdictTaxonomyAnnotation(status: string, nowIso?: string) {
  const category = taxonomyCategoryForStatus(status);
  const def = VERDICT_TAXONOMY[category];
  const reviewDueAt =
    def.reReviewAfterDays !== null && nowIso ? new Date(Date.parse(nowIso) + def.reReviewAfterDays * 86400_000).toISOString() : null;
  return {
    version: VERDICT_TAXONOMY_VERSION,
    category: def.id,
    label: def.label,
    displayWording: def.displayWording,
    criteria: def.criteria,
    requiredEvidence: def.requiredEvidence,
    reReviewAfterDays: def.reReviewAfterDays,
    reviewDueAt,
    firstClass: def.firstClass,
  };
}
