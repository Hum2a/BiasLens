/** Viewpoint diversity without false balance: contested spread vs settled consensus (PRJ-5708). */
import type { Story, StoryCluster } from "./schemas";
import { leanBandForBias } from "./coverageDiversity";

export const VIEWPOINT_DIVERSITY_VERSION = "viewpoint-diversity-v1";

export type ViewpointMode = "contested" | "consensus";

const SETTLEMENT_CUES = /\b(final|confirmed|settled|resolved|approved|rejected|elected|wins?|won|result|verdict|sentenced|appointed|withdrawn|dismissed|announced|ruling)\b/i;

export interface ViewpointDiversityAssessment {
  version: string;
  mode: ViewpointMode;
  contested: boolean;
  consensus: boolean;
  missingBalanceNotGap: boolean;
  stanceDistribution: { left: number; centre: number; right: number; unknown: number; total: number };
  biasSpread: number;
  distinctSources: number;
  dominantBand: string | null;
  balanceGap: boolean;
  warnings: { code: string; severity: "info" | "warning"; message: string }[];
  signals: { claimStatus: string | null; resolutionCue: boolean; distinctLeanBands: number; spreadThresholdMet: boolean; multiSource: boolean };
  notes: string[];
}

/**
 * Measure viewpoint distribution only when a topic is genuinely contested.
 * For settled/consensus clusters, missing "the other side" is explicitly not a balance gap.
 */
export function assessClusterViewpointDiversity(input: {
  cluster: Pick<StoryCluster, "topics" | "bias" | "sourceIds" | "representativeHeadline"> & Partial<Pick<StoryCluster, "summary" | "scores">>;
  members: Pick<Story, "title" | "excerpt" | "scores" | "sourceId">[];
  /** Optional explicit claim status when downstream claim/fact-check verification knows it. */
  claimStatus?: "contested" | "settled" | "unknown" | null;
  /** Optional threshold for bias spread that counts as meaningful disagreement (default 15). */
  spreadThreshold?: number;
}): ViewpointDiversityAssessment {
  const cluster = input.cluster;
  const members = input.members ?? [];
  const biasSpread = Math.max(0, Number(cluster.bias?.spread ?? 0));
  const spreadThreshold = Math.max(0, Number(input.spreadThreshold ?? 15));
  const distinctSources = new Set([...(cluster.sourceIds ?? []), ...members.map((m) => m.sourceId)]).size;
  const stanceDistribution = { left: 0, centre: 0, right: 0, unknown: 0, total: 0 };
  for (const m of members) {
    const band = leanBandForBias(m.scores?.bias.score);
    stanceDistribution[band]++;
    stanceDistribution.total++;
  }
  const bands = (["left", "centre", "right"] as const).filter((b) => stanceDistribution[b] > 0);
  const distributionBands = Object.entries(stanceDistribution).filter(([k, v]) => k !== "total" && v > 0);
  const dominant = distributionBands.sort((a, b) => b[1] - a[1])[0] ?? null;
  const dominantBand = dominant ? dominant[0] : null;
  const dominantShare = stanceDistribution.total && dominant ? dominant[1] / stanceDistribution.total : 0;
  const resolutionText = [cluster.representativeHeadline, cluster.summary ?? "", ...members.flatMap((m) => [m.title, m.excerpt ?? ""])].join(" ");
  const resolutionCue = SETTLEMENT_CUES.test(resolutionText);
  const claimStatus = input.claimStatus ?? null;
  const explicitSettled = claimStatus === "settled";
  const explicitContested = claimStatus === "contested";
  const spreadThresholdMet = biasSpread >= spreadThreshold;
  const multiSource = distinctSources >= 2;
  // Contested when explicitly marked contested, or when multiple sources span meaningful lean bands
  // without a settled/consensus cue. A settled resolution cue suppresses false-balance checks unless
  // claims are explicitly contested.
  const contested = explicitContested || (!explicitSettled && spreadThresholdMet && (multiSource || bands.length >= 2) && !resolutionCue);
  const mode: ViewpointMode = contested ? "contested" : "consensus";
  const warnings: ViewpointDiversityAssessment["warnings"] = [];
  let balanceGap = false;
  if (contested) {
    if (dominantShare >= 0.75 && stanceDistribution.total >= 2) {
      balanceGap = true;
      warnings.push({
        code: "viewpoint_imbalance",
        severity: "warning",
        message: `Contested topic: ${Math.round(dominantShare * 100)}% of member headlines lean ${dominantBand}; check for missing perspectives.`,
      });
    } else if (bands.length <= 1 && stanceDistribution.total >= 2) {
      balanceGap = true;
      warnings.push({ code: "viewpoint_single_band", severity: "warning", message: "Contested topic has member headlines from only one lean band." });
    }
  } else {
    warnings.push({
      code: "consensus_not_false_balance",
      severity: "info",
      message: resolutionCue || explicitSettled
        ? "Settled/consensus topic detected: missing opposing viewpoints are not treated as a balance gap."
        : "Topic not shown to be genuinely contested by reachable sources/stance spread: divergence is not assumed.",
    });
  }
  return {
    version: VIEWPOINT_DIVERSITY_VERSION,
    mode,
    contested,
    consensus: !contested,
    missingBalanceNotGap: !contested,
    stanceDistribution,
    biasSpread,
    distinctSources,
    dominantBand,
    balanceGap,
    warnings,
    signals: { claimStatus, resolutionCue, distinctLeanBands: bands.length, spreadThresholdMet, multiSource },
    notes: [
      "Viewpoint spread uses outlet/subject lean bands as a transparent proxy for stance; it is not a claim that every contested issue has exactly two sides.",
      "Consensus/settled topics report consensus rather than demanding false balance; only genuinely contested items receive balance-gap warnings.",
    ],
  };
}
