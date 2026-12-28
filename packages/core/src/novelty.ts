/** Novelty against recent headline corpus: rarity, velocity, per-category half-life decay, resurfacing (PRJ-5778). */
import { TOPIC_HALF_LIVES_HOURS } from "@biaslens/shared";

export const NOVELTY_VERSION = "novelty-v1";
export const NOVELTY_RULE =
  "rawCorpusNovelty = 100*(1-maxJaccard vs recent corpus); decayFactor = 0.5^(ageHours/topicHalfLife) unless resurfaced (updated>=6h after publish resets anchor); score = 0.8*raw*decay + 0.2*velocity";

const STOP = new Set(["the", "and", "for", "with", "from", "after", "over", "into", "that", "this", "have", "has", "are", "was", "were", "will", "would", "could", "should", "its", "their", "they", "them", "about", "amid", "says", "said", "new", "news"]);

function tokens(text: string): string[] {
  return (text ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !STOP.has(t));
}

function setJaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size && !b.size) return 1;
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

export interface CorpusNoveltyResult {
  version: string;
  score: number;
  rawCorpusNovelty: number;
  maxSimilarity: number;
  nearestHeadline: string | null;
  ageHours: number;
  halfLifeHours: number;
  decayFactor: number;
  resurfaced: boolean;
  velocity: number;
  band: "novel" | "moderate" | "rehashed" | "stale";
  evidence: string[];
  provenance: { version: string; rule: string; computedAt: string };
}

export function scoreCorpusNovelty(input: {
  title: string;
  excerpt?: string | null;
  corpus: ({ title: string; excerpt?: string | null } | string)[];
  now: Date;
  topics?: string[];
  velocity?: number;
  publishedAt?: string | null;
  updatedAt?: string | null;
}): CorpusNoveltyResult {
  const nowMs = input.now.getTime();
  const cand = new Set(tokens(`${input.title} ${input.excerpt ?? ""}`));
  let maxSim = 0;
  let nearest: string | null = null;
  let nearestTokens = new Set<string>();
  for (const doc of input.corpus) {
    const isStr = typeof doc === "string";
    const title = isStr ? doc : doc.title;
    const text = isStr ? doc : `${doc.title} ${doc.excerpt ?? ""}`;
    const toks = new Set(tokens(text));
    const sim = setJaccard(cand, toks);
    if (sim > maxSim) {
      maxSim = sim;
      nearest = title;
      nearestTokens = toks;
    }
  }
  const raw = Math.max(0, Math.min(100, Math.round(100 * (1 - maxSim))));
  let halfLife = TOPIC_HALF_LIVES_HOURS.default;
  for (const t of input.topics ?? []) {
    if (TOPIC_HALF_LIVES_HOURS[t]) {
      halfLife = TOPIC_HALF_LIVES_HOURS[t];
      break;
    }
  }
  const publishedMs = input.publishedAt ? Date.parse(input.publishedAt) : NaN;
  const updatedMs = input.updatedAt ? Date.parse(input.updatedAt) : NaN;
  const resurfaced = Number.isFinite(publishedMs) && Number.isFinite(updatedMs) && updatedMs - publishedMs >= 6 * 3600_000;
  const anchor = resurfaced ? updatedMs : Number.isFinite(publishedMs) ? publishedMs : nowMs;
  const ageHours = Math.max(0, Math.round(((nowMs - anchor) / 3600_000) * 100) / 100);
  const decayFactor = Math.round(Math.pow(0.5, ageHours / halfLife) * 10000) / 10000;
  const velocity = Math.max(0, Math.min(100, Math.round(input.velocity ?? 30)));
  const score = Math.max(0, Math.min(100, Math.round(0.8 * raw * decayFactor + 0.2 * velocity)));
  const band: CorpusNoveltyResult["band"] =
    raw < 25 ? "rehashed" : decayFactor < 0.35 ? "stale" : score >= 55 ? "novel" : "moderate";
  const shared = [...cand].filter((t) => nearestTokens.has(t)).slice(0, 8);
  const evidence = [
    nearest ? `nearest corpus headline: ${nearest} (Jaccard ${Math.round(maxSim * 100)}%)` : "no corpus headlines",
    `raw novelty ${raw}/100 (max similarity ${Math.round(maxSim * 100)}%)`,
    ...(shared.length ? [`shared terms: ${shared.join(", ")}`] : []),
    `topic half-life ${halfLife}h; age ${ageHours}h; decay ${decayFactor}${resurfaced ? " (resurfaced reset)" : ""}`,
    `velocity ${velocity}`,
  ];
  return {
    version: NOVELTY_VERSION,
    score,
    rawCorpusNovelty: raw,
    maxSimilarity: Math.round(maxSim * 10000) / 10000,
    nearestHeadline: nearest,
    ageHours,
    halfLifeHours: halfLife,
    decayFactor,
    resurfaced,
    velocity,
    band,
    evidence,
    provenance: { version: NOVELTY_VERSION, rule: NOVELTY_RULE, computedAt: input.now.toISOString() },
  };
}
