/** Bounded diversity weighting and echo-chamber warnings for ranked lists (PRJ-5710). */

export const DIVERSITY_GUARDRAIL_VERSION = "diversity-guardrail-v1";
export const DIVERSITY_GUARDRAIL_MAX_WEIGHT = 0.35;

export interface DiversityGuardrailPolicy {
  version: string;
  maxTopOutletShare: number;
  minDistinctSources: number;
  minItemsForWarning: number;
  maxDiversityWeight: number;
  criticalTopOutletShare: number;
}

export const DEFAULT_DIVERSITY_GUARDRAIL_POLICY: DiversityGuardrailPolicy = {
  version: DIVERSITY_GUARDRAIL_VERSION,
  maxTopOutletShare: 0.5,
  minDistinctSources: 3,
  minItemsForWarning: 5,
  maxDiversityWeight: DIVERSITY_GUARDRAIL_MAX_WEIGHT,
  criticalTopOutletShare: 0.75,
};

export function resolveDiversityGuardrailPolicy(env: Record<string, string | undefined> = {}): DiversityGuardrailPolicy {
  const num = (key: string, fallback: number, min: number, max: number) => {
    const raw = env[key];
    if (raw === undefined || raw === "") return fallback;
    const n = Number(raw);
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
  };
  const maxTop = num("DIVERSITY_GUARDRAIL_MAX_TOP_SHARE", DEFAULT_DIVERSITY_GUARDRAIL_POLICY.maxTopOutletShare, 0.1, 1);
  const critical = Math.max(maxTop, num("DIVERSITY_GUARDRAIL_CRITICAL_TOP_SHARE", DEFAULT_DIVERSITY_GUARDRAIL_POLICY.criticalTopOutletShare, 0.1, 1));
  return {
    version: DIVERSITY_GUARDRAIL_VERSION,
    maxTopOutletShare: maxTop,
    minDistinctSources: Math.round(num("DIVERSITY_GUARDRAIL_MIN_SOURCES", DEFAULT_DIVERSITY_GUARDRAIL_POLICY.minDistinctSources, 1, 20)),
    minItemsForWarning: Math.round(num("DIVERSITY_GUARDRAIL_MIN_ITEMS", DEFAULT_DIVERSITY_GUARDRAIL_POLICY.minItemsForWarning, 1, 100)),
    maxDiversityWeight: num("DIVERSITY_GUARDRAIL_MAX_WEIGHT", DEFAULT_DIVERSITY_GUARDRAIL_POLICY.maxDiversityWeight, 0, 1),
    criticalTopOutletShare: critical,
  };
}

export interface DiversityEntry {
  clusterId: string;
  sourceIds: string[];
  sourceNames?: (string | undefined)[];
}

export interface EchoChamberWarning {
  warning: boolean;
  code: "echo_chamber_source_concentration" | null;
  severity: "none" | "warning" | "critical";
  message: string;
  action: string;
}

export interface DiversityGuardrailAssessment {
  version: string;
  policy: DiversityGuardrailPolicy;
  itemCount: number;
  uniqueSources: number;
  totalSourceAppearances: number;
  sourceCounts: { sourceId: string; sourceName: string | null; count: number; share: number }[];
  topOutlet: { sourceId: string; sourceName: string | null; count: number; share: number } | null;
  echoChamber: EchoChamberWarning;
  diversityWeight: { configured: number; bounded: number; max: number; withinGuardrail: boolean };
  notes: string[];
}

/**
 * Assess source concentration in a ranked list and report an echo-chamber warning.
 * An outlet's count is the number of ranked clusters in which that outlet appears, so a
 * multi-outlet cluster can mention several sources without pretending they are one voice.
 */
export function assessRankedListDiversity(input: {
  entries: DiversityEntry[];
  weights?: Record<string, number | undefined>;
  policy?: DiversityGuardrailPolicy;
}): DiversityGuardrailAssessment {
  const policy = input.policy ?? DEFAULT_DIVERSITY_GUARDRAIL_POLICY;
  const entries = input.entries ?? [];
  const itemCount = entries.length;
  const sourceMap = new Map<string, { name: string | null; count: number }>();
  let totalSourceAppearances = 0;
  for (const entry of entries) {
    const ids = [...new Set((entry.sourceIds ?? []).filter(Boolean))];
    for (const sid of ids) {
      const cur = sourceMap.get(sid) ?? { name: null, count: 0 };
      const idx = entry.sourceIds.indexOf(sid);
      const name = entry.sourceNames?.[idx] ?? cur.name;
      sourceMap.set(sid, { name: name ?? cur.name, count: cur.count + 1 });
      totalSourceAppearances++;
    }
  }
  const sourceCounts = [...sourceMap.entries()]
    .map(([sourceId, v]) => ({ sourceId, sourceName: v.name, count: v.count, share: itemCount ? Math.round((v.count / itemCount) * 1000) / 1000 : 0 }))
    .sort((a, b) => b.count - a.count || a.sourceId.localeCompare(b.sourceId));
  const top = sourceCounts[0] ?? null;
  const uniqueSources = sourceCounts.length;
  const warn = itemCount >= policy.minItemsForWarning && ((top ? top.share : 0) > policy.maxTopOutletShare || uniqueSources < policy.minDistinctSources);
  const severity: EchoChamberWarning["severity"] = !warn ? "none" : top && (top.share >= policy.criticalTopOutletShare || uniqueSources === 1) ? "critical" : "warning";
  const echoChamber: EchoChamberWarning = warn
    ? {
        warning: true,
        code: "echo_chamber_source_concentration",
        severity,
        message: top
          ? `Echo-chamber risk: ${top.sourceName ?? top.sourceId} appears in ${Math.round(top.share * 100)}% of ${itemCount} ranked clusters (${uniqueSources} distinct source${uniqueSources === 1 ? "" : "s"}).`
          : "Echo-chamber risk: ranked list has too few distinct sources.",
        action: "Diversify presets/sources or lower confidence in source-concentrated results; do not treat repeated single-outlet framing as corroboration.",
      }
    : { warning: false, code: null, severity: "none", message: "Ranked list source mix is within diversity guardrails.", action: "" };
  const configured = Number(input.weights?.diversity ?? 0);
  const bounded = Math.min(Number.isFinite(configured) ? configured : 0, policy.maxDiversityWeight);
  return {
    version: DIVERSITY_GUARDRAIL_VERSION,
    policy,
    itemCount,
    uniqueSources,
    totalSourceAppearances,
    sourceCounts,
    topOutlet: top,
    echoChamber,
    diversityWeight: { configured: Math.round((Number.isFinite(configured) ? configured : 0) * 1000) / 1000, bounded: Math.round(bounded * 1000) / 1000, max: policy.maxDiversityWeight, withinGuardrail: Number.isFinite(configured) ? configured <= policy.maxDiversityWeight + 1e-9 : true },
    notes: [
      "Diversity weight is a normalized rank factor; the guardrail caps/records it (default max 0.35) so diversity never overrides risk/verification hard blocks (risk >=85 remains excluded).",
      "Echo-chamber warning is an interpretive prompt, not a verdict on individual outlets or a reason to add false balance.",
    ],
  };
}

/** Bound an explicit diversity weight to the guardrail cap without touching other factors. */
export function boundDiversityWeight(weight: number | undefined, policy: DiversityGuardrailPolicy = DEFAULT_DIVERSITY_GUARDRAIL_POLICY): { configured: number; bounded: number; max: number; withinGuardrail: boolean } {
  const configured = Number.isFinite(Number(weight)) ? Number(weight) : 0;
  const bounded = Math.min(Math.max(0, configured), policy.maxDiversityWeight);
  return { configured: Math.round(configured * 1000) / 1000, bounded: Math.round(bounded * 1000) / 1000, max: policy.maxDiversityWeight, withinGuardrail: configured <= policy.maxDiversityWeight + 1e-9 };
}
