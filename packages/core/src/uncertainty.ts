/** Confidence intervals + ranking uncertainty propagation (PRJ-5733). */
import type { RankedItem, ScoreInterval } from "@biaslens/shared";

export const UNCERTAINTY_VERSION = "uncertainty-v1";

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function makeInterval(point: number, margin: number, confidence: number, method: string, min: number, max: number): ScoreInterval {
  const low = clamp(Math.round(point - margin), min, max);
  const high = clamp(Math.round(point + margin), min, max);
  const p = clamp(Math.round(point), min, max);
  return { point: p, low: Math.min(low, p), high: Math.max(high, p), confidence: Math.round(clamp(confidence, 0, 1) * 100) / 100, method };
}

export interface ScoreUncertainty {
  version: string;
  bias: ScoreInterval;
  virality: ScoreInterval;
  memeability: ScoreInterval;
  freshness: ScoreInterval;
  risk: ScoreInterval;
}

/** Build confidence intervals for a ScoreObject. Margin grows as confidence falls (bounded). */
export function buildScoreUncertainty(input: {
  bias: { score: number; confidence: number };
  virality: { score: number; confidence: number };
  memeability: { score: number; confidence: number };
  freshness: { score: number; confidence: number };
  risk: { score: number; confidence: number };
}): ScoreUncertainty {
  const margin = (confidence: number, maxSpread: number, floor: number) => Math.max(floor, Math.round((1 - clamp(confidence, 0, 1)) * maxSpread + floor));
  return {
    version: UNCERTAINTY_VERSION,
    bias: makeInterval(input.bias.score, margin(input.bias.confidence, 60, 2), input.bias.confidence, "bias: ±((1-confidence)*60+2) clamped to [-100,100]", -100, 100),
    virality: makeInterval(input.virality.score, margin(input.virality.confidence, 35, 3), input.virality.confidence, "virality: ±((1-confidence)*35+3) clamped [0,100]", 0, 100),
    memeability: makeInterval(input.memeability.score, margin(input.memeability.confidence, 35, 3), input.memeability.confidence, "memeability: ±((1-confidence)*35+3) clamped [0,100]", 0, 100),
    freshness: makeInterval(input.freshness.score, margin(input.freshness.confidence, 30, 2), input.freshness.confidence, "freshness: ±((1-confidence)*30+2) clamped [0,100]", 0, 100),
    risk: makeInterval(input.risk.score, margin(input.risk.confidence, 30, 3), input.risk.confidence, "risk: ±((1-confidence)*30+3) clamped [0,100]", 0, 100),
  };
}

/**
 * Propagate uncertainty into ranking: composite interval = point ± avg score margin,
 * rankLow = 1 + count(other with interval.low > my interval.high) (definitely ahead),
 * rankHigh = 1 + count(other with interval.high >= my interval.low) (could be ahead/tied).
 */
export function attachRankingUncertainty(items: RankedItem[], confidenceFor: (item: RankedItem) => number): void {
  const provisional = items.map((item) => {
    const conf = clamp(confidenceFor(item), 0.3, 0.95);
    const margin = Math.max(4, Math.round((1 - conf) * 40 + 4));
    const low = Math.max(0, item.composite - margin);
    const high = item.composite + margin;
    return { item, low, high, margin, conf };
  });
  const byId = new Map(provisional.map((p) => [p.item.clusterId, p]));
  for (const p of provisional) {
    let definitelyAhead = 0;
    let couldBeAhead = 0;
    for (const o of provisional) {
      if (o === p) continue;
      if (o.low > p.high) definitelyAhead++;
      if (o.high >= p.low && o.item.clusterId !== p.item.clusterId) couldBeAhead++;
    }
    const rankLow = Math.min(p.item.rank, 1 + definitelyAhead);
    const rankHigh = Math.max(p.item.rank, Math.min(provisional.length, 1 + couldBeAhead));
    p.item.uncertainty = {
      version: UNCERTAINTY_VERSION,
      composite: {
        point: Math.round(p.item.composite * 100) / 100,
        low: Math.max(0, Math.round(p.low * 100) / 100),
        high: Math.round(p.high * 100) / 100,
        confidence: Math.round(p.conf * 100) / 100,
        method: "composite ± ((1-averageConfidence)*40+4); rank range from overlapping composite intervals",
      },
      rankLow: Math.min(rankLow, rankHigh),
      rankHigh,
    };
  }
  void byId;
}
