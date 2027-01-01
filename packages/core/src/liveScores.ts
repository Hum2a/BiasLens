import { MEMEABILITY_VERSION, type ScoreSignal, type Story, type StoryCluster } from "@biaslens/shared";
import { clamp } from "./hash";
import { computeBiasDistribution, electRepresentative, type LeadCandidate } from "./cluster";
import { computeFreshness, computeMemeability, computeViralityScore, textScores } from "./scoring";

/**
 * Read-time score refresh.
 *
 * The read model only rewrites a story when its content changes (free-tier write budget), so stored freshness never
 * decays and stored risk/memeability stay on whatever rubric was live at ingestion. Rankings, picks and briefs refresh
 * those four scores here, from the same pure functions ingestion uses, so every view of a story agrees.
 */

const HARD_BLOCK_SCORE = 85;
const REGRADED_FLAGS = new Set(["violence", "graphic_violence"]);

/**
 * A refresh may raise risk freely but may lower it only where the rubric itself changed (the violence categories), and
 * never below a stored hard block. Any other higher stored score was somebody's judgement and stands.
 */
function storedRiskStands(story: Story, liveScore: number): boolean {
  const stored = story.scores?.risk;
  if (!stored || stored.score <= liveScore) return false;
  return stored.score >= HARD_BLOCK_SCORE || !stored.flags.some((f) => REGRADED_FLAGS.has(f.type));
}

export function liveRisk(story: Story): { score: number; confidence: number; flags: ScoreSignal[] } {
  const live = textScores(story.title, story.excerpt).risk;
  if (storedRiskStands(story, live.score)) return story.scores!.risk;
  return { score: live.score, confidence: live.confidence, flags: live.flags };
}

/** Risk left once violence is set aside; news presets use it so war coverage is not demoted for being war coverage. */
export function nonViolenceRisk(story: Story): number {
  const live = textScores(story.title, story.excerpt).risk;
  return storedRiskStands(story, live.score) ? story.scores!.risk.score : live.nonViolenceScore;
}

/** The five values behind a story's memeability, as the weights see them (PRJ-5830). */
export function memeSubscales(story: Story, cluster: StoryCluster | undefined) {
  const { cues } = textScores(story.title, story.excerpt);
  const meme = computeMemeability({ cues, risk: liveRisk(story), clusterSpread: cluster?.bias.spread, distinctSources: Math.max(1, cluster?.sourceIds.length ?? 1) });
  return {
    subscales: {
      absurdity: cues.absurdity,
      // Unknown spread counts as none in the score, so it does here too.
      framingContrast: cluster ? meme.contrastScore : 0,
      relatability: cues.relatability,
      captionability: cues.captionability,
      sensationalism: cues.sensationalism,
    },
    memeability: meme.score,
    version: MEMEABILITY_VERSION,
  };
}

export function refreshStoryScores(story: Story, ctx: { spread: number; distinctSources: number; now: Date }): Story {
  if (!story.scores) return story;
  const { cues } = textScores(story.title, story.excerpt);
  const risk = liveRisk(story);
  const meme = computeMemeability({ cues, risk, clusterSpread: ctx.spread, distinctSources: ctx.distinctSources });
  const freshness = computeFreshness(story.publishedAt, story.fetchedAt, story.topics, ctx.now);
  const virality = computeViralityScore({ distinctSources: ctx.distinctSources, freshness: freshness.score, sensationalism: cues.sensationalism, memeability: meme.score });
  return {
    ...story,
    scores: {
      ...story.scores,
      risk,
      memeability: { ...story.scores.memeability, score: meme.score, signals: meme.signals },
      freshness: { score: freshness.score, confidence: freshness.confidence, signals: [freshness.signal] },
      virality: { ...story.scores.virality, score: virality },
    },
  };
}

/** Who a cluster's outlets and lead story are, given the members that still count. */
export function currentLead(cluster: Pick<StoryCluster, "sourceIds" | "representativeArticleId" | "representativeHeadline">, shrank: boolean, members: LeadCandidate[], trustTierBySource?: Record<string, number>) {
  const rep = members.find((m) => m.id === cluster.representativeArticleId) ?? electRepresentative(members, trustTierBySource);
  return {
    sourceIds: shrank ? [...new Set(members.map((m) => m.sourceId))] : cluster.sourceIds,
    representativeArticleId: rep.id,
    representativeHeadline: rep.id === cluster.representativeArticleId ? cluster.representativeHeadline : rep.title,
  };
}

/**
 * Bring one cluster up to date with the members that still belong to it. `members` must already exclude stories that
 * moved to another cluster. Returns null when nothing is left.
 */
export function refreshCluster(
  cluster: StoryCluster,
  members: Story[],
  opts: { now: Date; trustTierBySource?: Record<string, number> },
): { cluster: StoryCluster; members: Story[] } | null {
  if (!members.length) return null;
  const shrank = members.length < cluster.articleIds.length;
  const lead = currentLead(cluster, shrank, members, opts.trustTierBySource);
  const { sourceIds } = lead;
  const bias = shrank ? computeBiasDistribution(members) : cluster.bias;
  const ctx = { spread: bias.spread, distinctSources: Math.max(1, sourceIds.length), now: opts.now };
  const fresh = members.map((m) => refreshStoryScores(m, ctx));
  const base: StoryCluster = {
    ...cluster,
    articleIds: shrank ? members.map((m) => m.id) : cluster.articleIds,
    ...lead,
    bias,
  };
  const scored = fresh.map((m) => m.scores).filter((s): s is NonNullable<Story["scores"]> => Boolean(s));
  if (!cluster.scores || !scored.length) return { cluster: base, members: fresh };
  const maxOf = (fn: (s: NonNullable<Story["scores"]>) => number) => clamp(Math.round(Math.max(...scored.map(fn))), 0, 100);
  const storedBlock = cluster.scores.risk >= HARD_BLOCK_SCORE && !shrank ? cluster.scores.risk : 0;
  base.scores = {
    ...cluster.scores,
    virality: maxOf((s) => s.virality.score),
    memeability: maxOf((s) => s.memeability.score),
    freshness: maxOf((s) => s.freshness.score),
    risk: Math.max(storedBlock, maxOf((s) => s.risk.score)),
    diversity: sourceIds.length <= 1 ? 0 : cluster.scores.diversity,
  };
  return { cluster: base, members: fresh };
}

/**
 * The stories that count in each cluster. A story that moved between clusters can still be listed by its old one, which
 * made the same headline rank several times and made `pick_for_meme` resolve a different (or missing) cluster. A member
 * counts only in the cluster its own `clusterId` names; if that cluster is absent, it counts in the newest that lists it.
 */
export function ownMembers<S extends Pick<Story, "id" | "clusterId">>(clusters: Pick<StoryCluster, "id" | "articleIds" | "lastSeenAt">[], storiesById: Map<string, S>, known?: Map<string, string[]>): Map<string, S[]> {
  const present = new Set([...(known?.keys() ?? []), ...clusters.map((c) => c.id)]);
  // A story settled in a known cluster goes back to its own when that one is now included too.
  const added = new Set(known ? clusters.filter((c) => !known.has(c.id)).map((c) => c.id) : []);
  const taken = new Set([...(known?.values() ?? [])].flat());
  const out = new Map<string, S[]>();
  for (const cluster of [...clusters].sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt) || a.id.localeCompare(b.id))) {
    const settled = known?.get(cluster.id);
    const members: S[] = [];
    for (const id of settled ?? cluster.articleIds) {
      const s = storiesById.get(id);
      if (!s) continue;
      if (settled ? !s.clusterId || !added.has(s.clusterId) : s.clusterId === cluster.id) members.push(s);
      else if (settled) continue;
      else if (!s.clusterId || !present.has(s.clusterId)) {
        if (taken.has(id)) continue;
        taken.add(id);
        members.push(s);
      }
    }
    out.set(cluster.id, members);
  }
  return out;
}

/** Reconcile a whole read-model snapshot, or some of its clusters when `known` holds `ownMembers` ids for all of them. */
export function refreshSnapshot(
  clusters: StoryCluster[],
  storiesById: Map<string, Story>,
  opts: { now: Date; trustTierBySource?: Record<string, number>; known?: Map<string, string[]> },
): { clusters: StoryCluster[]; storiesById: Map<string, Story> } {
  const outStories = new Map(storiesById);
  const out: StoryCluster[] = [];
  const owned = ownMembers(clusters, storiesById, opts.known);
  const kept = new Map<string, StoryCluster>();
  const newestFirst = [...clusters].sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt) || a.id.localeCompare(b.id));
  for (const cluster of newestFirst) {
    const members = owned.get(cluster.id)!;
    if (cluster.lifecycle === "takedown" || cluster.lifecycle === "quarantined" || cluster.lifecycle === "archived") {
      kept.set(cluster.id, cluster);
      continue;
    }
    const refreshed = refreshCluster(cluster, members, opts);
    if (!refreshed) continue;
    kept.set(cluster.id, refreshed.cluster);
    for (const m of refreshed.members) outStories.set(m.id, m);
  }
  // Preserve the caller's order so tie-breaks and pagination stay stable.
  for (const c of clusters) {
    const k = kept.get(c.id);
    if (k) out.push(k);
  }
  return { clusters: out, storiesById: outStories };
}
