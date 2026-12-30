/**
 * What meme results say about our scores (PRJ-5829 to PRJ-5832). Pure and repeatable: the same posts always give the same report.
 * Nothing here changes a score. It can only suggest weights, and a person has to approve and ship them.
 * Method: docs/ops/POST_PERFORMANCE_FEEDBACK.md.
 */
import { hashText64 } from "./memeDedupe";
import type { PostPerformanceRecord } from "./postPerformance";
import { MEMEABILITY_VERSION, MEMEABILITY_WEIGHTS, PRESETS, PRESET_VERSION, type RankingFactor } from "./rubrics";
import type { PresetName } from "./schemas";

export const PERFORMANCE_ATTRIBUTION_VERSION = "performance-attribution-v1";
export const SUBSCALES = Object.keys(MEMEABILITY_WEIGHTS) as Subscale[];
export type Subscale = keyof typeof MEMEABILITY_WEIGHTS;
export type SubscaleValues = Record<Subscale, number>;

export const ATTRIBUTION_RULES = {
  /** Results before this are still climbing. After it, old posts pick up late likes that new ones have not had time for. */
  settledFromHours: 48,
  settledToHours: 14 * 24,
  /** The reading closest to this age is used, so every post is compared at about the same age. */
  targetHours: 72,
  /** A post reached by few people is pulled towards the account's usual result, as if this many more people had seen it. */
  reachPrior: 200,
  /** Results further than this many spreads from the middle are capped, so one viral post cannot decide a weight. */
  outlierSpreads: 3,
  minPosts: 40,
  minFormats: 3,
  minPostsPerFormat: 5,
  /** Most a weight may move in one proposal, as a share of itself. */
  maxStep: 0.2,
  resamples: 1000,
  folds: 5,
} as const;

/** One stored measurement: the results, and the scores the story had. No account, agent or reader is recorded. */
export interface StoredPerformance {
  recordId: string;
  postKey: string;
  platform: string;
  postedAt: string;
  measuredAt: string;
  storyId: string | null;
  formatId: string | null;
  metrics: { reach: number | null; likes: number; comments: number; shares: number; saves: number; follows: number };
  /** Null when the story is not known, or is no longer stored. `factors` are the ranking inputs as they were when the meme was posted. */
  scores: { subscales: SubscaleValues; memeability: number | null; version: string; factors?: Partial<Record<RankingFactor, number>> } | null;
  savedAt: string;
}

export const toStoredPerformance = (r: PostPerformanceRecord, scores: StoredPerformance["scores"], savedAt: string): StoredPerformance => ({
  recordId: r.recordId,
  postKey: r.postKey,
  platform: r.platform,
  postedAt: r.postedAt,
  measuredAt: r.measuredAt,
  storyId: r.joins.storyId,
  formatId: r.joins.formatId,
  metrics: { reach: r.metrics.reach ?? null, likes: r.metrics.likes, comments: r.metrics.comments, shares: r.metrics.shares, saves: r.metrics.saves, follows: r.metrics.follows ?? 0 },
  scores,
  savedAt,
});

type Verdict = "helps" | "hurts" | "unclear" | "no_spread";

export interface AttributionReport {
  version: typeof PERFORMANCE_ATTRIBUTION_VERSION;
  weightsVersion: string;
  posts: { stored: number; used: number; tooNew: number; noReach: number; noScores: number; noFormat: number; onlyOneInFormat: number };
  formats: { formatId: string; posts: number; resultPer1000: number }[];
  capped: number;
  /** Change in result, in spreads, when the subscale is one spread higher and the format is the same. */
  effects: { subscale: Subscale; effect: number | null; low: number | null; high: number | null; verdict: Verdict }[];
  /** How well each set of weights orders posts it was not fitted on, from -1 to 1. */
  heldOut: { current: number | null; suggested: number | null };
  suggestion: { weights: SubscaleValues; changes: { subscale: Subscale; from: number; to: number }[] } | null;
  /** Why there is no suggestion. Empty when there is one. */
  blockers: string[];
  note: string;
}

const round = (n: number, d = 3) => Math.round(n * 10 ** d) / 10 ** d;
const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / (v.length || 1);
const spread = (v: number[]) => Math.sqrt(mean(v.map((x) => (x - mean(v)) ** 2)));
const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};
/** A fixed sequence, so a report never changes unless the posts do. */
const sequence = (seed: number) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;

const worth = (m: StoredPerformance["metrics"]) => m.likes + 2 * m.comments + 3 * m.shares + 2 * m.saves + 4 * m.follows;

interface Row {
  key: string;
  format: string;
  x: number[];
  y: number;
}

/** Takes the format's average out of every column, so only posts in the same format are compared. */
function withinFormat(rows: Row[]): Row[] {
  const groups = new Map<string, Row[]>();
  for (const r of rows) groups.set(r.format, [...(groups.get(r.format) ?? []), r]);
  const averages = new Map([...groups].map(([f, g]) => [f, { y: mean(g.map((o) => o.y)), x: g[0]!.x.map((_, i) => mean(g.map((o) => o.x[i]!))) }]));
  return rows.map((r) => {
    const a = averages.get(r.format)!;
    return { ...r, y: r.y - a.y, x: r.x.map((v, i) => v - a.x[i]!) };
  });
}

/** Ridge regression within formats, on columns scaled to one spread. A column with no spread gets null. */
function fit(groups: Row[][], w: number): (number | null)[] {
  const all = Array.from({ length: w }, (_, i) => i);
  // Sums of products around each format's own average. The last column is the result.
  const C = Array.from({ length: w + 1 }, () => new Array<number>(w + 1).fill(0));
  for (const g of groups) {
    const total = new Array<number>(w + 1).fill(0);
    for (const r of g) {
      for (let a = 0; a <= w; a++) {
        const va = a < w ? r.x[a]! : r.y;
        total[a]! += va;
        for (let b = a; b <= w; b++) C[a]![b]! += va * (b < w ? r.x[b]! : r.y);
      }
    }
    for (let a = 0; a <= w; a++) for (let b = a; b <= w; b++) C[a]![b]! -= (total[a]! * total[b]!) / g.length;
  }
  const size = C.map((row, i) => Math.sqrt(Math.max(0, row[i]!)));
  const live = all.filter((i) => size[i]! > 1e-4);
  const out: (number | null)[] = all.map((i) => (size[i]! > 1e-4 ? 0 : null));
  if (size[w]! < 1e-6 || !live.length) return out;
  const between = (a: number, b: number) => (a <= b ? C[a]![b]! : C[b]![a]!) / (size[a]! * size[b]!);
  // The small penalty keeps two subscales that move together from taking wild opposite values.
  const A = live.map((a) => [...live.map((b) => between(a, b) + (a === b ? 0.1 : 0)), between(a, w)]);
  const n = live.length;
  for (let c = 0; c < n; c++) {
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = A[r]![c]! / A[c]![c]!;
      for (let k = c; k <= n; k++) A[r]![k]! -= f * A[c]![k]!;
    }
  }
  live.forEach((i, c) => (out[i] = A[c]![n]! / A[c]![c]!));
  return out;
}

/** Rank correlation. */
function order(a: number[], b: number[]): number | null {
  const ranks = (v: number[]) => {
    const s = v.map((x, i) => [x, i] as const).sort((p, q) => p[0] - q[0]);
    const r = new Array<number>(v.length);
    for (let i = 0; i < s.length; ) {
      let j = i;
      while (j + 1 < s.length && s[j + 1]![0] === s[i]![0]) j++;
      for (let k = i; k <= j; k++) r[s[k]![1]] = (i + j) / 2;
      i = j + 1;
    }
    return r;
  };
  const [ra, rb] = [ranks(a), ranks(b)];
  const [ma, mb, sa, sb] = [mean(ra), mean(rb), spread(ra), spread(rb)];
  return sa && sb ? mean(ra.map((x, i) => (x - ma) * (rb[i]! - mb))) / (sa * sb) : null;
}

/** Moves only the subscales whose effect is clear, by at most `maxStep`, and keeps the total at 1. */
function nudge(effects: { effect: number | null; clear: boolean }[], base: number[]): number[] {
  const step = ATTRIBUTION_RULES.maxStep;
  const moved = base.map((w, i) => (effects[i]!.clear ? w * (1 + Math.max(-step, Math.min(step, effects[i]!.effect!))) : w));
  const total = moved.reduce((a, b) => a + b, 0);
  return moved.map((w) => w / total);
}

function measure(rows: Row[], seed: number) {
  const random = sequence(seed);
  const byFormat = [...new Set(rows.map((r) => r.format))].map((f) => rows.filter((r) => r.format === f));
  const w = rows[0]!.x.length;
  const effects = fit(byFormat, w);
  const draws = Array.from({ length: ATTRIBUTION_RULES.resamples }, () => fit(byFormat.map((g) => g.map(() => g[Math.floor(random() * g.length)]!)), w));
  return effects.map((effect, i) => {
    const v = draws.map((d) => d[i]).filter((x): x is number => x !== null && x !== undefined).sort((a, b) => a - b);
    if (effect === null || !v.length) return { effect: null, low: null, high: null, clear: false };
    // Several are tested at once, so each needs a 99% range to keep the whole report near 95%.
    const cut = Math.floor(v.length * 0.005);
    const low = v[cut]!;
    const high = v[v.length - 1 - cut]!;
    return { effect, low, high, clear: low > 0 || high < 0 };
  });
}

/** The shared work: which of `names` went with better results, and what their weights would become. */
function analyse<K extends string>(stored: readonly StoredPerformance[], now: Date, names: K[], base: number[], valuesOf: (s: StoredPerformance) => number[] | null, thing: string) {
  const R = ATTRIBUTION_RULES;
  const posts = { stored: 0, used: 0, tooNew: 0, noReach: 0, noScores: 0, noFormat: 0, onlyOneInFormat: 0 };
  const byPost = new Map<string, StoredPerformance[]>();
  for (const s of stored) byPost.set(s.postKey, [...(byPost.get(s.postKey) ?? []), s]);
  posts.stored = byPost.size;
  const age = (s: StoredPerformance) => (Date.parse(s.measuredAt) - Date.parse(s.postedAt)) / 3_600_000;
  const settled: StoredPerformance[] = [];
  for (const [, list] of [...byPost].sort(([a], [b]) => a.localeCompare(b))) {
    const inTime = list.filter((s) => age(s) >= R.settledFromHours && age(s) <= R.settledToHours && Date.parse(s.measuredAt) <= now.getTime());
    const pick = inTime.sort((a, b) => Math.abs(age(a) - R.targetHours) - Math.abs(age(b) - R.targetHours) || a.recordId.localeCompare(b.recordId))[0];
    if (!pick) posts.tooNew++;
    else if (!pick.metrics.reach) posts.noReach++;
    else if (!valuesOf(pick)) posts.noScores++;
    else if (!pick.formatId) posts.noFormat++;
    else settled.push(pick);
  }
  // Per person reached, so a post shown to more people does not win for that alone.
  // The middle post, not the average: one viral post would raise what every small post is pulled towards.
  const usual = settled.length ? median(settled.map((s) => worth(s.metrics) / s.metrics.reach!)) : 0;
  const rate = (s: StoredPerformance) => (worth(s.metrics) + R.reachPrior * usual) / (s.metrics.reach! + R.reachPrior);
  const raw = settled.map((s) => Math.log(rate(s) * 1000 + 1));
  const middle = raw.length ? median(raw) : 0;
  const limit = R.outlierSpreads * 1.4826 * (raw.length ? median(raw.map((v) => Math.abs(v - middle))) : 0);
  let capped = 0;
  const all: Row[] = settled.map((s, i) => {
    const y = limit > 0 ? Math.max(middle - limit, Math.min(middle + limit, raw[i]!)) : raw[i]!;
    if (y !== raw[i]) capped++;
    return { key: s.postKey, format: s.formatId!, x: valuesOf(s)!, y };
  });
  const size = (f: string) => all.filter((r) => r.format === f).length;
  const rows = all.filter((r) => size(r.format) > 1);
  posts.onlyOneInFormat = all.length - rows.length;
  posts.used = rows.length;

  const blockers: string[] = [];
  const bigFormats = new Set(rows.filter((r) => size(r.format) >= R.minPostsPerFormat).map((r) => r.format)).size;
  if (rows.length < R.minPosts) blockers.push(`Needs ${R.minPosts} usable posts, has ${rows.length}.`);
  if (bigFormats < R.minFormats) blockers.push(`Needs ${R.minFormats} formats with ${R.minPostsPerFormat} or more posts, has ${bigFormats}.`);

  const seed = (parseInt(hashText64(rows.map((r) => `${r.key}:${r.y.toFixed(6)}`).join("|")).slice(0, 7), 16) % 2147483646) + 1;
  const found = rows.length >= 10 ? measure(rows, seed) : names.map(() => ({ effect: null, low: null, high: null, clear: false }));
  const within = withinFormat(rows);
  const score = (w: number[], x: number[]) => x.reduce((t, v, i) => t + v * w[i]!, 0);
  const heldOut: AttributionReport["heldOut"] = { current: null, suggested: null };
  let suggestion: { weights: Record<K, number>; changes: { name: K; from: number; to: number }[] } | null = null;
  if (!blockers.length) {
    if (!found.some((f) => f.clear)) blockers.push(`No ${thing} has a clear effect.`);
    else {
      // Each fold is ordered with weights worked out from the other folds only.
      const shuffled = rows.map((_, i) => i);
      const random = sequence(seed + 1);
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
      }
      const current: number[] = [];
      const suggested: number[] = [];
      const truth: number[] = [];
      for (let f = 0; f < R.folds; f++) {
        const out = new Set(shuffled.filter((_, i) => i % R.folds === f));
        const weights = nudge(measure(rows.filter((_, i) => !out.has(i)), seed + 2 + f), base);
        for (const i of out) {
          truth.push(within[i]!.y);
          current.push(score(base, within[i]!.x));
          suggested.push(score(weights, within[i]!.x));
        }
      }
      heldOut.current = round(order(current, truth) ?? 0);
      heldOut.suggested = round(order(suggested, truth) ?? 0);
      const weights = nudge(found, base).map((w) => round(w));
      // Rounding can leave the total a thousandth out. The largest weight takes the difference.
      weights[weights.indexOf(Math.max(...weights))]! += round(1 - weights.reduce((a, b) => a + b, 0));
      if (heldOut.suggested <= heldOut.current) blockers.push("New weights do not order unseen posts better than the current ones.");
      else suggestion = { weights: Object.fromEntries(names.map((s, i) => [s, round(weights[i]!)])) as Record<K, number>, changes: names.map((name, i) => ({ name, from: base[i]!, to: round(weights[i]!) })).filter((c) => c.from !== c.to) };
    }
  }

  return {
    posts,
    formats: [...new Set(all.map((r) => r.format))]
      .map((f) => ({ formatId: f, posts: size(f), resultPer1000: round(Math.exp(mean(all.filter((r) => r.format === f).map((r) => r.y))) - 1, 1) }))
      .sort((a, b) => b.posts - a.posts || a.formatId.localeCompare(b.formatId)),
    capped,
    effects: names.map((name, i) => {
      const f = found[i]!;
      return { name, effect: f.effect === null ? null : round(f.effect), low: f.low === null ? null : round(f.low), high: f.high === null ? null : round(f.high), verdict: (f.effect === null ? "no_spread" : !f.clear ? "unclear" : f.effect > 0 ? "helps" : "hurts") as Verdict };
    }),
    heldOut,
    suggestion,
    blockers,
    /** How well a set of weights orders these posts, comparing only posts in the same format. */
    ordering: (w: number[]) => (rows.length >= 10 ? order(within.map((r) => score(w, r.x)), within.map((r) => r.y)) : null),
  };
}

const REPORT_NOTE = "Shows what went with better results, not what caused them. Only stories someone chose to make memes from are here. Changes no score.";

export function buildAttributionReport(stored: readonly StoredPerformance[], now: Date): AttributionReport {
  const { ordering: _, effects, suggestion, ...rest } = analyse(stored, now, SUBSCALES, SUBSCALES.map((s) => MEMEABILITY_WEIGHTS[s] as number), (s) => (s.scores ? SUBSCALES.map((k) => s.scores!.subscales[k]) : null), "subscale");
  return {
    version: PERFORMANCE_ATTRIBUTION_VERSION,
    weightsVersion: MEMEABILITY_VERSION,
    ...rest,
    effects: effects.map(({ name, ...e }) => ({ subscale: name, ...e })),
    suggestion: suggestion && { weights: suggestion.weights, changes: suggestion.changes.map(({ name, ...c }) => ({ subscale: name, ...c })) },
    note: REPORT_NOTE,
  };
}

export const PRESET_REPLAY_VERSION = "preset-replay-v1";

export interface PresetReplayReport extends Omit<AttributionReport, "version" | "effects" | "suggestion"> {
  version: typeof PRESET_REPLAY_VERSION;
  preset: PresetName;
  /** How well the preset's order matches how the posts did, from -1 to 1. 0 is no better than chance. */
  ordering: number | null;
  /** lift: how much worse the order gets without this weight. Below zero, the order is better without it. */
  weights: { factor: RankingFactor; weight: number; lift: number | null; effect: number | null; low: number | null; high: number | null; verdict: Verdict }[];
  suggestion: { weights: Partial<Record<RankingFactor, number>>; changes: { factor: RankingFactor; from: number; to: number }[] } | null;
}

/** Replays a preset over posted memes: would each of its weights have put the better ones first (PRJ-5900)? */
export function buildPresetReplay(stored: readonly StoredPerformance[], preset: PresetName, now: Date): PresetReplayReport {
  const names = (Object.entries(PRESETS[preset].weights) as [RankingFactor, number][]).filter(([, w]) => w > 0).map(([k]) => k);
  const base = names.map((k) => PRESETS[preset].weights[k]!);
  const { ordering, effects, suggestion, ...rest } = analyse(stored, now, names, base, (s) => {
    const f = s.scores?.factors;
    return f && names.every((k) => typeof f[k] === "number") ? names.map((k) => f[k]!) : null;
  }, "weight");
  const full = ordering(base);
  return {
    version: PRESET_REPLAY_VERSION,
    preset,
    weightsVersion: `${PRESET_VERSION}:${preset}`,
    ...rest,
    ordering: full === null ? null : round(full),
    weights: effects.map(({ name, ...e }, i) => {
      const without = ordering(base.map((w, j) => (j === i ? 0 : w)));
      return { factor: name, weight: base[i]!, lift: full === null ? null : round(full - (without ?? 0)), ...e };
    }),
    suggestion: suggestion && { weights: suggestion.weights, changes: suggestion.changes.map(({ name, ...c }) => ({ factor: name, ...c })) },
    note: `${REPORT_NOTE} Safety limits and the risk penalty are left out of the replay.`,
  };
}

export const WEIGHT_PROPOSAL_STATES = ["proposed", "approved", "rejected"] as const;
export interface WeightProposal {
  proposalId: string;
  status: (typeof WEIGHT_PROPOSAL_STATES)[number];
  createdAt: string;
  createdBy: string;
  report: (AttributionReport & { suggestion: NonNullable<AttributionReport["suggestion"]> }) | (PresetReplayReport & { suggestion: NonNullable<PresetReplayReport["suggestion"]> });
  decision: { by: string; at: string; reason: string } | null;
}

/** Null when the evidence is too thin. The same evidence always gives the same id, so it cannot be proposed twice. */
export function buildWeightProposal(report: AttributionReport | PresetReplayReport, by: string, at: string): WeightProposal | null {
  if (!report.suggestion) return null;
  const found = "effects" in report ? report.effects : report.weights;
  return { proposalId: `wp_${hashText64(JSON.stringify([report.weightsVersion, report.posts, found, report.suggestion])).slice(0, 16)}`, status: "proposed", createdAt: at, createdBy: by, report: { ...report, suggestion: report.suggestion } as WeightProposal["report"], decision: null };
}
