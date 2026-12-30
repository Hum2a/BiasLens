/**
 * Picks the headlines most worth labelling next (PRJ-5818). Pure and repeatable: the same stories and labels give the same picks.
 * Method and results: docs/ops/ACTIVE_LEARNING.md.
 */
import { SCALES, type CalibrationItem, type CalibrationLabels, type Scale } from "./calibration";
import { sha256Hex } from "./hash";
import { scoreStory } from "./scoring";

export const ACTIVE_LEARNING_VERSION = "active-learning-v1";

export const PICK_REASONS = ["risk_near_cutoff", "meme_near_cutoff", "wording_unclear", "random"] as const;
export type PickReason = (typeof PICK_REASONS)[number];

/** Share of a batch for each reason. The random third is what shows how the scorer does on ordinary news. */
export const PICK_SHARES: Record<Exclude<PickReason, "random">, number> = { risk_near_cutoff: 0.25, meme_near_cutoff: 0.15, wording_unclear: 0.27 };
/** Scores further than this from the cut-off are not close calls. */
const NEAR = 40;
/** No outlet may fill more than this share of a batch. */
const SOURCE_SHARE = 1 / 6;

/** The cut-offs the live scorer is judged on in the calibration report. */
const CUTOFF = { risk: 60, memeability: 30, lean: 20, sensationalism: 20 } as const;
const LEAN = { left: -1, centre: 0, right: 1 } as const;

function scores(title: string, source: string | undefined): Record<Scale, number> {
  const s = scoreStory({ title, sourceId: source ?? "bbc-news", publishedAt: "2026-12-29T20:00:00Z", distinctSources: 1 }, new Date("2026-12-30T00:00:00Z"));
  return { risk: s.risk.score, memeability: s.memeability.score, lean: s.bias.score, sensationalism: s.sensationalism?.score ?? 0 };
}

const level = (l: CalibrationLabels, scale: Scale) => (scale === "lean" ? LEAN[l.lean] : l[scale]);

/** Scales where the raters differ, and scales where they agree and the scorer does not. */
export function labelIssues(item: CalibrationItem): { unsure: Scale[]; wrong: Scale[] } {
  const s = scores(item.title, item.source);
  const unsure = SCALES.filter((k) => level(item.a, k) !== level(item.b, k));
  const wrong = SCALES.filter((k) => {
    if (unsure.includes(k)) return false;
    const n = level(item.a, k);
    if (k === "lean") return n === 0 ? Math.abs(s.lean) >= CUTOFF.lean : s.lean * n < CUTOFF.lean;
    if (k === "sensationalism") return n > 0 ? s[k] <= CUTOFF[k] : s[k] > CUTOFF[k];
    // The middle level of risk and meme potential is a judgement call, so either score is fine.
    if (n === 1) return false;
    return k === "risk" ? s.risk >= CUTOFF.risk !== (n === 2) : s.memeability > CUTOFF.memeability !== (n === 2);
  });
  return { unsure, wrong };
}

const features = (title: string) => {
  const words = (title.toLowerCase().match(/[\p{L}']+/gu) ?? []).map((w) => w.replace(/(ing|ed|s)$/, ""));
  return [...new Set([...words, ...(/\?/.test(title) ? ["#question"] : []), ...(/!/.test(title) ? ["#exclaim"] : []), ...(/['"‘“]/.test(title) ? ["#quote"] : []), ...(/:/.test(title) ? ["#colon"] : [])])];
};

/** Naive Bayes on the labels so far: how likely a headline is to be called loaded. Only ever used to choose what to label. */
function loadedModel(labelled: readonly CalibrationItem[]): (title: string) => number {
  const total = [0, 0];
  const seen = new Map<string, [number, number]>();
  for (const item of labelled)
    for (const l of [item.a, item.b]) {
      const y = l.sensationalism > 0 ? 1 : 0;
      total[y]!++;
      for (const f of features(item.title)) {
        const c = seen.get(f) ?? [0, 0];
        c[y]++;
        seen.set(f, c);
      }
    }
  return (title) => {
    let z = Math.log((total[1]! + 1) / (total[0]! + 1));
    for (const f of features(title)) {
      const c = seen.get(f);
      if (c && c[0] + c[1] >= 2) z += Math.log((c[1] + 0.5) / (total[1]! + 1)) - Math.log((c[0] + 0.5) / (total[0]! + 1));
    }
    return 1 / (1 + Math.exp(-z));
  };
}

export interface PoolStory {
  id: string;
  title: string;
  source: string;
}
export interface Pick extends PoolStory {
  reason: PickReason;
}

/** `labelled` headlines are never picked again. Fewer are returned only when the pool runs out. */
export function pickForLabelling(pool: readonly PoolStory[], labelled: readonly CalibrationItem[], size: number, seed: string): Pick[] {
  const key = (t: string) => features(t).sort().join(" ");
  const taken = new Set(labelled.map((i) => key(i.title)));
  const perOutlet = Math.max(1, Math.ceil(size * SOURCE_SHARE));
  const perSource = new Map<string, number>();
  const picks: Pick[] = [];
  const shuffled = [...pool].map((p) => ({ p, h: sha256Hex(`${seed}:${p.id}`) })).sort((a, b) => (a.h < b.h ? -1 : a.h > b.h ? 1 : a.p.id.localeCompare(b.p.id))).map(({ p }) => p);
  const take = (from: readonly PoolStory[], reason: PickReason, limit: number) => {
    let n = 0;
    for (const p of from) {
      if (n >= limit || picks.length >= size) return;
      const k = key(p.title);
      if (taken.has(k) || (perSource.get(p.source) ?? 0) >= perOutlet) continue;
      taken.add(k);
      perSource.set(p.source, (perSource.get(p.source) ?? 0) + 1);
      picks.push({ ...p, reason });
      n++;
    }
  };
  // Random first, from the whole pool, so it stays a fair sample.
  const chosen = Object.entries(PICK_SHARES).map(([r, share]) => [r as Exclude<PickReason, "random">, Math.round(size * share)] as const);
  take(shuffled, "random", size - chosen.reduce((n, [, c]) => n + c, 0));
  const loaded = loadedModel(labelled);
  const rated = shuffled.map((p) => ({ p, s: scores(p.title, p.source) }));
  const near = (k: "risk" | "memeability") => rated.map(({ p, s }) => ({ p, d: Math.abs(s[k] - CUTOFF[k]), on: s[k] > 0 })).filter((r) => r.on && r.d <= NEAR).sort((a, b) => a.d - b.d).map((r) => r.p);
  const order: Record<Exclude<PickReason, "random">, PoolStory[]> = {
    risk_near_cutoff: near("risk"),
    meme_near_cutoff: near("memeability"),
    wording_unclear: rated.map(({ p, s }) => ({ p, d: Math.abs(loaded(p.title) - (s.sensationalism > CUTOFF.sensationalism ? 1 : 0)) })).sort((a, b) => b.d - a.d).map((r) => r.p),
  };
  for (const [reason, count] of chosen) take(order[reason], reason, count);
  take(shuffled, "random", size - picks.length);
  // Mixed up again, so the order does not tell a rater why a headline was picked.
  return picks.sort((a, b) => { const [x, y] = [sha256Hex(`${seed}:mix:${a.id}`), sha256Hex(`${seed}:mix:${b.id}`)]; return x < y ? -1 : x > y ? 1 : 0; });
}
