/**
 * Fairness readout for a change of ranking weights, and which order readers get at a given time (PRJ-6209).
 *
 * There is no reader id to randomise by, and there will not be one. So time is split into slots, and chance decides
 * which slots show the trial order. Everyone sees the same order at the same moment. Both orders are ranked from the
 * same stories in every slot, so the readout compares like with like.
 */
import { biasSeedFor, hashText64, leanBandForBias, type ExperimentGuardrails, type RankedItem, type StoryCluster } from "@biaslens/shared";

export const RANKING_EXPERIMENT_VERSION = "ranking-experiment-v1";
/** The feed shows this many. */
export const READOUT_TOP = 60;
/** Shares of fewer stories than this say nothing. */
export const READOUT_MIN_ITEMS = 20;

export type ExperimentArm = "current" | "trial";

/** Slots come in pairs, one of each arm in a random order, so both get the same time and similar hours. */
export function armAt(planHash: string, startedAt: string, slotHours: number, now: Date): { slot: number; arm: ExperimentArm } {
  const slot = Math.max(0, Math.floor((now.getTime() - Date.parse(startedAt)) / (slotHours * 3600_000)));
  const trialFirst = parseInt(hashText64(`${planHash}|${Math.floor(slot / 2)}`).slice(-6), 16) % 2 === 0;
  return { slot, arm: (slot % 2 === 0) === trialFirst ? "trial" : "current" };
}

export interface ExposureShares {
  items: number;
  /** By the lead outlet's lean. For an outlet without one, by the wording, and unknown when that shows nothing. */
  lean: Record<"left" | "centre" | "right" | "unknown", number>;
  /** Groups scored 60 or more to either side. */
  extremeLean: number;
  topOutlet: { sourceId: string; share: number };
  /** Lead outlets as if each had an equal share. Higher is more varied. */
  effectiveOutlets: number;
  topics: Record<string, number>;
  /** Groups with a risk score of 60 or more. */
  risky: number;
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/** What a reader sees most: a story counts for less the lower it is listed. */
export function exposureShares(items: readonly RankedItem[], clusterById: ReadonlyMap<string, StoryCluster>, leadSource: (item: RankedItem) => string | undefined): ExposureShares {
  const top = items.slice(0, READOUT_TOP);
  const total = top.reduce((n, _, i) => n + 1 / Math.log2(i + 2), 0) || 1;
  const lean = { left: 0, centre: 0, right: 0, unknown: 0 };
  const outlets: Record<string, number> = {};
  const topics: Record<string, number> = {};
  let extremeLean = 0;
  let risky = 0;
  top.forEach((item, i) => {
    const share = 1 / Math.log2(i + 2) / total;
    const cluster = clusterById.get(item.clusterId);
    const source = leadSource(item) ?? "unknown";
    const seed = biasSeedFor(source);
    const worded = cluster?.bias.median ?? 0;
    lean[leanBandForBias(seed.confidence > 0 ? seed.score : Math.abs(worded) >= 20 ? worded : undefined)] += share;
    if (Math.abs(worded) >= 60) extremeLean += share;
    outlets[source] = (outlets[source] ?? 0) + share;
    const topic = cluster?.topics?.[0] ?? "general";
    topics[topic] = (topics[topic] ?? 0) + share;
    if (item.scores.risk >= 60) risky += share;
  });
  const [sourceId = "none", share = 0] = Object.entries(outlets).sort((a, b) => b[1] - a[1])[0] ?? [];
  const squares = Object.values(outlets).reduce((n, s) => n + s * s, 0);
  const rounded = <T extends Record<string, number>>(r: T) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, round(v)])) as T;
  return { items: top.length, lean: rounded(lean), extremeLean: round(extremeLean), topOutlet: { sourceId, share: round(share) }, effectiveOutlets: squares ? round(1 / squares) : 0, topics: rounded(topics), risky: round(risky) };
}

export interface FairnessReadout {
  version: string;
  current: ExposureShares;
  trial: ExposureShares;
  /** Any one of these stops the trial. */
  breaches: string[];
}

const pct = (n: number) => `${Math.round(n * 1000) / 10}%`;

export function compareExposure(current: ExposureShares, trial: ExposureShares, limits: ExperimentGuardrails): FairnessReadout {
  const breaches: string[] = [];
  const f = limits.fairnessSlices;
  const fewest = Math.min(current.items, trial.items);
  if (fewest < READOUT_MIN_ITEMS) breaches.push(`too_few_stories: ${fewest} listed, ${READOUT_MIN_ITEMS} needed`);
  for (const band of ["left", "centre", "right", "unknown"] as const) {
    if (Math.abs(trial.lean[band] - current.lean[band]) > f.maxLeanShift) breaches.push(`lean_shift: ${band} went from ${pct(current.lean[band])} to ${pct(trial.lean[band])}`);
  }
  if (trial.extremeLean - current.extremeLean > f.maxExtremeLeanRise) breaches.push(`extreme_lean: went from ${pct(current.extremeLean)} to ${pct(trial.extremeLean)}`);
  for (const topic of new Set([...Object.keys(current.topics), ...Object.keys(trial.topics)])) {
    const [a, b] = [current.topics[topic] ?? 0, trial.topics[topic] ?? 0];
    if (Math.abs(b - a) > f.maxTopicShift) breaches.push(`topic_shift: ${topic} went from ${pct(a)} to ${pct(b)}`);
  }
  if (trial.risky - current.risky > f.maxRiskyRise) breaches.push(`risky_stories: went from ${pct(current.risky)} to ${pct(trial.risky)}`);
  const o = limits.sourceDiversity;
  if (trial.topOutlet.share > o.maxTopOutletShare) breaches.push(`one_outlet: ${trial.topOutlet.sourceId} has ${pct(trial.topOutlet.share)}, limit ${pct(o.maxTopOutletShare)}`);
  if (trial.topOutlet.share - current.topOutlet.share > o.minTopOutletShareGuard) breaches.push(`one_outlet_rise: the top outlet went from ${pct(current.topOutlet.share)} to ${pct(trial.topOutlet.share)}`);
  return { version: RANKING_EXPERIMENT_VERSION, current, trial, breaches };
}

export interface ExperimentResult {
  slots: number;
  better: number;
  worse: number;
  same: number;
  medianDifference: number | null;
  /** Chance of a split at least this uneven if the trial made no difference. */
  pValue: number | null;
  verdict: "too_early" | "more_varied" | "less_varied" | "no_clear_difference";
}

/** Whether the trial showed a wider spread of outlets, slot by slot. */
export function experimentResult(readouts: readonly Pick<FairnessReadout, "current" | "trial">[], minimumSlots: number): ExperimentResult {
  const diffs = readouts.map((r) => r.trial.effectiveOutlets - r.current.effectiveOutlets).sort((a, b) => a - b);
  const better = diffs.filter((d) => d > 0).length;
  const worse = diffs.filter((d) => d < 0).length;
  const n = better + worse;
  let tail = 0;
  // Exact two-sided sign test.
  for (let k = 0, p = 0.5 ** n; k <= Math.min(better, worse); p = (p * (n - k)) / (k + 1), k++) tail += p;
  const pValue = n ? round(Math.min(1, 2 * tail)) : null;
  const mid = Math.floor(diffs.length / 2);
  const medianDifference = diffs.length ? round(diffs.length % 2 ? diffs[mid] : (diffs[mid - 1] + diffs[mid]) / 2) : null;
  const verdict = diffs.length < minimumSlots ? "too_early" : pValue === null || pValue >= 0.05 ? "no_clear_difference" : better > worse ? "more_varied" : "less_varied";
  return { slots: diffs.length, better, worse, same: diffs.length - n, medianDifference, pValue, verdict };
}
