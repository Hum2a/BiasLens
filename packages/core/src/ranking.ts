import {
  PRESET_VERSION,
  PRESETS,
  type PresetName,
  type RankedItem,
  type Story,
  type StoryCluster,
} from "@biaslens/shared";
import { clamp, round2 } from "./hash";
import { nonViolenceRisk } from "./liveScores";
import { textScores } from "./scoring";
import { scoreStaleness } from "./scoreStage";
import { computeUkRelevance } from "./ukRelevance";
import { attachRankingUncertainty } from "./uncertainty";

export type RankFactor =
  | "freshness"
  | "virality"
  | "memeability"
  | "diversity"
  | "riskInverse"
  | "absurdity"
  | "fandom"
  | "positivity"
  | "authority"
  | "confidence"
  | "ukRelevance";

const FACTOR_ORDER: RankFactor[] = [
  "freshness",
  "virality",
  "memeability",
  "diversity",
  "riskInverse",
  "absurdity",
  "fandom",
  "positivity",
  "authority",
  "confidence",
  "ukRelevance",
];

export interface SearchFilters {
  q?: string;
  topic?: string;
  sourceId?: string;
  since?: string;
  until?: string;
  minBias?: number;
  maxBias?: number;
  minMeme?: number;
  maxRisk?: number;
  lifecycle?: string;
}

export type MatchField = "headline" | "summary" | "topic" | "source";

export interface MatchExplanation {
  terms: string[];
  fields: { field: MatchField; terms: string[] }[];
  score: number;
}

/** Lowercase query terms for AND-matching (PRJ-5986); punctuation treated as separators. */
export function queryTerms(q: string | undefined): string[] {
  if (!q) return [];
  const words = q
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  return [...new Set(words)].slice(0, 12);
}

/** Explain why a cluster matches a text query: matched terms, field labels and a relevance score (PRJ-5986). */
export function explainClusterMatch(
  cluster: StoryCluster,
  members: Story[],
  q: string | undefined,
  sourceNameBySource?: Record<string, string>,
): MatchExplanation | null {
  const terms = queryTerms(q);
  if (terms.length === 0) return null;
  const fieldTexts: { field: MatchField; weight: number; text: string }[] = [
    { field: "headline", weight: 3, text: [cluster.representativeHeadline, ...members.map((m) => m.title)].join(" ").toLowerCase() },
    { field: "summary", weight: 1.5, text: [cluster.summary, ...members.map((m) => m.excerpt ?? "")].join(" ").toLowerCase() },
    { field: "topic", weight: 2, text: cluster.topics.join(" ").toLowerCase() },
    {
      field: "source",
      weight: 1,
      text: [cluster.sourceIds.join(" "), ...cluster.sourceIds.map((id) => sourceNameBySource?.[id] ?? "")].join(" ").toLowerCase(),
    },
  ];
  const perField = new Map<MatchField, string[]>();
  let score = 0;
  for (const term of terms) {
    let bestWeight = 0;
    let matchedAny = false;
    for (const f of fieldTexts) {
      if (f.text.includes(term)) {
        matchedAny = true;
        bestWeight = Math.max(bestWeight, f.weight);
        const list = perField.get(f.field) ?? [];
        if (!list.includes(term)) list.push(term);
        perField.set(f.field, list);
      }
    }
    if (!matchedAny) return null; // AND semantics: every term must match somewhere
    score += bestWeight;
  }
  const phrase = (q ?? "").toLowerCase().trim();
  if (phrase.length >= 3 && fieldTexts.some((f) => (f.field === "headline" || f.field === "summary") && f.text.includes(phrase))) {
    score += 2; // phrase bonus
  }
  const order: MatchField[] = ["headline", "summary", "topic", "source"];
  return {
    terms,
    fields: order.filter((f) => (perField.get(f)?.length ?? 0) > 0).map((field) => ({ field, terms: perField.get(field) ?? [] })),
    score: Math.round(score * 100) / 100,
  };
}

export interface RankInput {
  clusters: StoryCluster[];
  storiesById: Map<string, Story> | Record<string, Story>;
  sourceNameBySource?: Record<string, string>;
  trustTierBySource?: Record<string, number>;
  preset?: PresetName;
  weights?: Record<string, number>;
  filters?: SearchFilters;
  allowRisky?: boolean;
  now?: Date;
}

export function factorValues(
  cluster: StoryCluster,
  rep: Story,
  trustTierBySource?: Record<string, number>,
): Record<RankFactor, number> {
  const scores = cluster.scores ?? { virality: 0, memeability: 0, freshness: 0, risk: 0, diversity: 0 };
  const derived = textScores(rep.title, rep.excerpt).cues;
  const tiers = cluster.sourceIds.map((id) => trustTierBySource?.[id] ?? 3);
  const bestTier = Math.min(...tiers);
  const authority = cluster.scores?.authority ?? clamp((6 - bestTier) * 20, 0, 100);
  const repScores = rep.scores;
  const confidence = repScores
    ? round2(
        ((repScores.bias.confidence + repScores.virality.confidence + repScores.memeability.confidence + repScores.freshness.confidence) / 4) * 100,
      )
    : 50;
  return {
    freshness: scores.freshness,
    virality: scores.virality,
    memeability: scores.memeability,
    diversity: scores.diversity,
    riskInverse: 100 - scores.risk,
    absurdity: derived.absurdity,
    fandom: derived.fandom,
    positivity: derived.positivity,
    authority,
    confidence,
    ukRelevance: clamp(rep.ukRelevance?.score ?? computeUkRelevance(rep.title, rep.excerpt).score, 0, 100),
  };
}

function getStory(stories: Map<string, Story> | Record<string, Story>, id: string): Story | undefined {
  if (stories instanceof Map) return stories.get(id);
  return stories[id];
}

export function matchesFilters(cluster: StoryCluster, members: Story[], f: SearchFilters = {}): boolean {
  if (f.topic && !cluster.topics.map((t) => t.toLowerCase()).includes(f.topic.toLowerCase())) return false;
  if (f.sourceId) {
    const wanted = String(f.sourceId).split(",").map((s) => s.trim()).filter(Boolean);
    if (wanted.length > 0 && !wanted.some((id) => cluster.sourceIds.includes(id))) return false;
  }
  if (f.lifecycle && cluster.lifecycle !== f.lifecycle) return false;
  if (f.minBias !== undefined && cluster.bias.median < f.minBias) return false;
  if (f.maxBias !== undefined && cluster.bias.median > f.maxBias) return false;
  if (f.minMeme !== undefined && (cluster.scores?.memeability ?? 0) < f.minMeme) return false;
  if (f.maxRisk !== undefined && (cluster.scores?.risk ?? 0) > f.maxRisk) return false;
  if (f.since) {
    const t = Date.parse(f.since);
    if (Number.isFinite(t) && Date.parse(cluster.lastSeenAt) < t) return false;
  }
  if (f.until) {
    const t = Date.parse(f.until);
    if (Number.isFinite(t) && Date.parse(cluster.firstSeenAt) > t) return false;
  }
  if (f.q) {
    const q = f.q.toLowerCase().trim();
    if (q) {
      const terms = queryTerms(q);
      const hay = [
        cluster.representativeHeadline,
        cluster.summary,
        cluster.topics.join(" "),
        cluster.sourceIds.join(" "),
        ...members.map((m) => `${m.title} ${m.excerpt ?? ""}`),
      ].join(" ").toLowerCase();
      if (terms.length > 0) {
        if (!terms.every((t) => hay.includes(t))) return false;
      } else if (!hay.includes(q)) {
        return false;
      }
    }
  }
  return true;
}

export function effectiveWeights(preset: PresetName, custom?: Record<string, number>): Record<RankFactor, number> {
  const base = PRESETS[preset].weights as Partial<Record<RankFactor, number>>;
  const merged: Partial<Record<RankFactor, number>> = { ...base };
  if (custom) {
    for (const k of FACTOR_ORDER) {
      if (typeof custom[k] === "number" && Number.isFinite(custom[k])) {
        merged[k] = clamp(custom[k], 0, 1);
      }
    }
  }
  // Safety: safe presets keep at least 0.10 riskInverse weight.
  if (["safe-viral", "wholesome", "shitpost"].includes(preset)) {
    merged.riskInverse = Math.max(merged.riskInverse ?? 0, 0.1);
  }
  const total = FACTOR_ORDER.reduce((a, k) => a + (merged[k] ?? 0), 0);
  const out = {} as Record<RankFactor, number>;
  for (const k of FACTOR_ORDER) out[k] = total > 0 ? round2((merged[k] ?? 0) / total) : 0;
  return out;
}

export function buildExplanation(
  preset: PresetName,
  weights: Record<RankFactor, number>,
  values: Record<RankFactor, number>,
  contributions: { factor: string; contribution: number }[],
  risk: number,
  riskMultiplier: number,
): string {
  const top = [...contributions].sort((a, b) => b.contribution - a.contribution).slice(0, 2);
  const parts: string[] = [];
  if (top.length >= 1) {
    const f1 = top[0].factor;
    parts.push(`${humanFactor(f1)} (${Math.round(values[f1 as RankFactor])}/100, weight ${Math.round((weights[f1 as RankFactor] ?? 0) * 100)}%)`);
  }
  if (top.length >= 2) {
    const f2 = top[1].factor;
    parts.push(`${humanFactor(f2)} (${Math.round(values[f2 as RankFactor])}/100)`);
  }
  const riskLabel = risk >= 85 ? "blocked" : risk >= 60 ? "elevated" : risk >= 30 ? "moderate" : "low";
  const riskNote = riskMultiplier < 1 ? ` Risk is ${riskLabel} (${risk}/100), so the score is multiplied by ${riskMultiplier}.` : ` Risk is ${riskLabel} (${risk}/100).`;
  return `Under the ${preset} preset, the main factors are ${parts.join(" and ") || "freshness and coverage"}.${riskNote}`;
}

function humanFactor(f: string): string {
  const map: Record<string, string> = {
    freshness: "freshness",
    virality: "buzz",
    memeability: "meme potential",
    diversity: "source diversity",
    riskInverse: "low risk",
    absurdity: "absurdity",
    fandom: "fandom/lore relevance",
    positivity: "positivity",
    authority: "source authority",
    confidence: "score confidence",
    ukRelevance: "UK relevance",
  };
  return map[f] ?? f;
}

export interface RankResult {
  preset: PresetName;
  weights: Record<RankFactor, number>;
  items: RankedItem[];
  excludedCount: number;
  presetVersion: string;
}

export function rankClusters(input: RankInput): RankResult {
  const preset = input.preset ?? "balanced";
  const cfg = PRESETS[preset];
  const weights = effectiveWeights(preset, input.weights);
  const now = input.now ?? new Date();
  const computedAt = now.toISOString();
  const items: RankedItem[] = [];
  let excludedCount = 0;

  for (const cluster of input.clusters) {
    if (cluster.lifecycle === "takedown" || cluster.lifecycle === "quarantined") continue;
    // Archived/expired clusters leave the live ranking; they remain searchable when explicitly filtered.
    if (cluster.lifecycle === "archived" && input.filters?.lifecycle !== "archived") continue;
    const rep = getStory(input.storiesById, cluster.representativeArticleId);
    if (!rep) continue;
    const members = cluster.articleIds.map((id) => getStory(input.storiesById, id)).filter((s): s is Story => Boolean(s));
    if (!matchesFilters(cluster, members, input.filters)) continue;
    const values = factorValues(cluster, rep, input.trustTierBySource);
    const rawScores = cluster.scores ?? { virality: 0, memeability: 0, freshness: 0, risk: 0, diversity: 0 };
    const risk = rawScores.risk;

    // Hard-blocked controversy cases never surface in any preset (PRJ-5771).
    const excluded = risk >= cfg.riskExcludeThreshold || Boolean(rep.scores?.controversy?.hardBlock);
    if (excluded) {
      excludedCount++;
      continue;
    }
    const newsworthy =
      Boolean(cfg.newsworthyViolence) &&
      members.some((m) => textScores(m.title, m.excerpt).risk.score >= cfg.riskDemoteThreshold) &&
      members.every((m) => nonViolenceRisk(m) < cfg.riskDemoteThreshold);
    const riskAdjusted = risk >= cfg.riskDemoteThreshold && !input.allowRisky && !newsworthy;
    const multiplier = riskAdjusted ? cfg.riskDemoteMultiplier : 1;

    const contributions: { factor: string; raw: number; normalised: number; weight: number; contribution: number }[] = [];
    let composite = 0;
    for (const f of FACTOR_ORDER) {
      const w = weights[f];
      if (!w) continue;
      const normalised = values[f];
      const contribution = w * normalised;
      composite += contribution;
      contributions.push({ factor: f, raw: normalised, normalised, weight: w, contribution: round2(contribution) });
    }
    composite = round2(composite * multiplier);

    const staleScores = members.map((m) => scoreStaleness(m.scores)).find(Boolean) ?? undefined;
    const explanation = buildExplanation(preset, weights, values, contributions, risk, multiplier) + (staleScores ? " Some scores are out of date." : "");
    items.push({
      rank: 0,
      clusterId: cluster.id,
      storyId: rep.id,
      headline: rep.title,
      sourceName: input.sourceNameBySource?.[rep.sourceId] ?? rep.sourceId,
      url: rep.canonicalUrl || rep.url,
      publishedAt: rep.publishedAt ?? null,
      preset,
      composite,
      scores: {
        bias: cluster.bias.median,
        biasConfidence: rep.scores?.bias.confidence ?? 0,
        biasSpread: cluster.bias.spread,
        virality: rawScores.virality,
        memeability: rawScores.memeability,
        freshness: rawScores.freshness,
        risk: rawScores.risk,
        diversity: rawScores.diversity,
      },
      ...(staleScores ? { staleScores } : {}),
      explanation,
      contributions,
      riskAdjustment: {
        included: true,
        multiplier,
        reason: riskAdjusted ? `Risk ${risk} >= ${cfg.riskDemoteThreshold}; demoted for ${preset}` : undefined,
      },
      computedAt,
      presetVersion: PRESET_VERSION,
      weights: weights as unknown as Record<string, number>,
      memberCount: cluster.articleIds.length,
      lifecycle: cluster.lifecycle,
      topics: cluster.topics,
    });
  }

  // Each headline ranks once, under the cluster it scores best in.
  const clusterById = new Map(input.clusters.map((c) => [c.id, c]));
  items.sort((a, b) => {
    if (b.composite !== a.composite) return b.composite - a.composite;
    if (b.scores.freshness !== a.scores.freshness) return b.scores.freshness - a.scores.freshness;
    if (b.scores.virality !== a.scores.virality) return b.scores.virality - a.scores.virality;
    const ca = clusterById.get(a.clusterId)!;
    const cb = clusterById.get(b.clusterId)!;
    if (ca.firstSeenAt !== cb.firstSeenAt) return ca.firstSeenAt.localeCompare(cb.firstSeenAt);
    return a.clusterId.localeCompare(b.clusterId);
  });
  const seenStories = new Set<string>();
  const unique = items.filter((item) => !seenStories.has(item.storyId) && Boolean(seenStories.add(item.storyId)));
  items.length = 0;
  items.push(...unique);
  items.forEach((item, i) => (item.rank = i + 1));
  // Propagate score uncertainty into composite intervals and rank ranges (PRJ-5733).
  attachRankingUncertainty(items, (item) => {
    const cluster = clusterById.get(item.clusterId);
    const rep = cluster ? getStory(input.storiesById, cluster.representativeArticleId) : undefined;
    const s = rep?.scores;
    if (!s) return 0.6;
    return (s.bias.confidence + s.virality.confidence + s.memeability.confidence + s.freshness.confidence + s.risk.confidence) / 5;
  });

  return { preset, weights, items, excludedCount, presetVersion: PRESET_VERSION };
}
