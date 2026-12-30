import {
  GAMING_TEMPLATE_KEEP,
  GAMING_DEMOTE_MULTIPLIER,
  GAMING_DEMOTE_THRESHOLD,
  GAMING_DETECTION_VERSION,
  PRESET_VERSION,
  PRESETS,
  RANK_FACTORS,
  RANKING_CONTRACT_VERSION,
  RankableScoresSchema,
  hasTopic,
  type PresetName,
  type RankFactor,
  type RankedItem,
  type Story,
  type StoryCluster,
} from "@biaslens/shared";
import { clamp, round2, sha256Hex } from "./hash";
import { nonViolenceRisk } from "./liveScores";
import { leanBasis, textScores } from "./scoring";
import { scoreStaleness } from "./scoreStage";
import { computeUkRelevance } from "./ukRelevance";
import { attachRankingUncertainty } from "./uncertainty";
import { explainClusterMatch, queryTerms } from "./searchMatch";

export type { RankFactor };
const FACTOR_ORDER = RANK_FACTORS;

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
  if (f.topic && !matchesTopic(cluster.topics, f.topic, members)) return false;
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
      if (queryTerms(q).length > 0) {
        if (!explainClusterMatch(cluster, members, q)) return false;
      } else if (![cluster.representativeHeadline, cluster.summary].join(" ").toLowerCase().includes(q)) {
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
  /** Groups left out because a stored score was missing or out of range. */
  invalidCount?: number;
  /** The same key always means the same stories in the same order. */
  rankingKey: string;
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
  let invalidCount = 0;

  for (const cluster of input.clusters) {
    if (cluster.lifecycle === "takedown" || cluster.lifecycle === "quarantined") continue;
    // Archived/expired clusters leave the live ranking; they remain searchable when explicitly filtered.
    if (cluster.lifecycle === "archived" && input.filters?.lifecycle !== "archived") continue;
    const rep = getStory(input.storiesById, cluster.representativeArticleId);
    if (!rep) continue;
    const members = cluster.articleIds.map((id) => getStory(input.storiesById, id)).filter((s): s is Story => Boolean(s));
    if (!matchesFilters(cluster, members, input.filters)) continue;
    const values = factorValues(cluster, rep, input.trustTierBySource);
    const rawScores = cluster.scores;
    // A missing risk score must not read as "no risk", and one broken number would upset the whole order.
    if (!rawScores || !RankableScoresSchema.safeParse({ ...rawScores, bias: cluster.bias.median }).success || !FACTOR_ORDER.every((f) => values[f] >= 0 && values[f] <= 100)) {
      invalidCount++;
      continue;
    }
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
    const gaming = textScores(rep.title, rep.excerpt).gaming;
    const gamed = gaming.score >= GAMING_DEMOTE_THRESHOLD;
    const multiplier = (riskAdjusted ? cfg.riskDemoteMultiplier : 1) * (gamed ? GAMING_DEMOTE_MULTIPLIER : 1);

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
        leanBasis: leanBasis(members),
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
        reason:
          [riskAdjusted ? `Risk ${risk} >= ${cfg.riskDemoteThreshold}; demoted for ${preset}` : "", gamed ? `Looks written to win ranking: ${gaming.reason}` : ""].filter(Boolean).join(". ") || undefined,
      },
      computedAt,
      presetVersion: PRESET_VERSION,
      weights: weights as unknown as Record<string, number>,
      memberCount: cluster.articleIds.length,
      lifecycle: cluster.lifecycle,
      topics: cluster.topics,
    });
  }

  // One outlet swapping names in the same sentence keeps its best few; the rest rank lower (PRJ-5835).
  const templates = new Map<string, RankedItem[]>();
  for (const item of items) {
    const rep = getStory(input.storiesById, item.storyId)!;
    const { template } = textScores(rep.title, rep.excerpt);
    if (template) templates.set(`${rep.sourceId}|${template}`, [...(templates.get(`${rep.sourceId}|${template}`) ?? []), item]);
  }
  for (const group of templates.values()) {
    const stories = [...new Set(group.sort((a, b) => b.composite - a.composite || (a.storyId < b.storyId ? -1 : 1)).map((i) => i.storyId))];
    for (const item of group) {
      if (stories.indexOf(item.storyId) < GAMING_TEMPLATE_KEEP) continue;
      item.composite = round2(item.composite * GAMING_DEMOTE_MULTIPLIER);
      item.riskAdjustment.multiplier = round2(item.riskAdjustment.multiplier * GAMING_DEMOTE_MULTIPLIER);
      item.riskAdjustment.reason = [item.riskAdjustment.reason, `One of ${stories.length} headlines from this outlet with the same wording and different names`].filter(Boolean).join(". ");
    }
  }

  // Each headline ranks once, under the cluster it scores best in.
  const clusterById = new Map(input.clusters.map((c) => [c.id, c]));
  const rankingKey = `rk_${sha256Hex(
    JSON.stringify([
      RANKING_CONTRACT_VERSION,
      PRESET_VERSION,
      GAMING_DETECTION_VERSION,
      preset,
      FACTOR_ORDER.map((f) => weights[f]),
      items.map((i) => [i.clusterId, i.storyId, i.composite, i.scores.freshness, i.scores.virality, clusterById.get(i.clusterId)!.firstSeenAt]).sort((a, b) => (a[0]! < b[0]! ? -1 : 1)),
    ]),
  ).slice(0, 20)}`;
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

  return { preset, weights, items, excludedCount, invalidCount, rankingKey, presetVersion: PRESET_VERSION };
}

/**
 * `wanted` is one topic or several separated by commas. A story matches if it has any of them (PRJ-6032). Ids, short
 * names and other names all work: topic:sport.football, football and soccer are the same filter (PRJ-6061).
 */
export function matchesTopic(topics: readonly string[], wanted: string, members: readonly Pick<Story, "topicLabels">[] = []): boolean {
  const list = wanted.split(",").map((t) => t.trim()).filter(Boolean);
  const labels = members.flatMap((m) => m.topicLabels?.labels ?? []);
  return list.length === 0 || list.some((w) => hasTopic({ topics, labels }, w));
}
