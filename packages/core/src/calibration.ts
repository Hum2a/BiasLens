/** Rater agreement and scorer checks on the calibration headlines (PRJ-5812, PRJ-5813, PRJ-5814, PRJ-5815). */
import { computeWeightedKappa } from "./reliability";
import { scoreStory } from "./scoring";

export const SCALES = ["lean", "memeability", "sensationalism", "risk"] as const;
export type Scale = (typeof SCALES)[number];

export interface CalibrationLabels {
  lean: "left" | "centre" | "right";
  memeability: number;
  sensationalism: number;
  risk: number;
}

export interface CalibrationItem {
  id: string;
  /** Pilot headlines shaped the rubric. Agreement is reported on the check set only. */
  set: "pilot" | "check";
  kind: string;
  source?: string;
  title: string;
  a: CalibrationLabels;
  b: CalibrationLabels;
}

const LEAN = { left: -1, centre: 0, right: 1 };
const step = (labels: CalibrationLabels, scale: Scale): number => (scale === "lean" ? LEAN[labels.lean] : labels[scale]);

export function scaleAgreement(a: CalibrationLabels[], b: CalibrationLabels[], scale: Scale): { kappa: number; same: number } {
  const [x, y] = [a.map((l) => step(l, scale)), b.map((l) => step(l, scale))];
  return { kappa: computeWeightedKappa(x, y), same: x.length ? x.filter((v, i) => v === y[i]).length / x.length : 0 };
}

export function evaluateCalibration(items: CalibrationItem[]) {
  const check = items.filter((i) => i.set === "check");
  const agreement = Object.fromEntries(SCALES.map((s) => [s, scaleAgreement(check.map((i) => i.a), check.map((i) => i.b), s)])) as Record<Scale, { kappa: number; same: number }>;

  const now = new Date("2026-12-30T00:00:00Z");
  const scored = items.map((item) => ({ item, scores: scoreStory({ title: item.title, sourceId: item.source ?? "bbc-news", publishedAt: "2026-12-29T20:00:00Z", distinctSources: 1 }, now) }));
  type Scored = (typeof scored)[number];
  const tally = (scale: Scale, wanted: (step: number) => boolean, right: (s: Scored) => boolean) => {
    const used = scored.filter(({ item }) => step(item.a, scale) === step(item.b, scale) && wanted(step(item.a, scale)));
    return { right: used.filter(right).length, total: used.length, missed: used.filter((s) => !right(s)).map((s) => s.item.title) };
  };
  return {
    agreement,
    scorer: {
      neverJoke: tally("risk", (n) => n === 2, (s) => s.scores.risk.score >= 60),
      safe: tally("risk", (n) => n === 0, (s) => s.scores.risk.score < 60),
      notFunny: tally("memeability", (n) => n === 0, (s) => s.scores.memeability.score <= 30),
      funny: tally("memeability", (n) => n === 2, (s) => s.scores.memeability.score > 30),
      neutral: tally("lean", (n) => n === 0, (s) => Math.abs(s.scores.bias.score) < 20),
      sided: tally("lean", (n) => n !== 0, (s) => s.scores.bias.score * LEAN[s.item.a.lean] >= 20),
      loaded: tally("sensationalism", (n) => n > 0, (s) => (s.scores.sensationalism?.score ?? 0) > 20),
    },
  };
}
