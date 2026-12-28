import { inferOwnershipGroup, inferSourceRole, type ScoreObject, type Story, type StoryCluster, type ClusterLifecycle } from "@biaslens/shared";
import { extractEntitiesFromTexts, jaccard, tokenize } from "./text";
import { idFromHash, clamp, round2, sha256Hex } from "./hash";
import { scoreStory } from "./scoring";
import { extractKeyphrases } from "./keyphrases";
import { buildClusterBullets, computeBulletsMaterialHash, BULLETS_VERSION } from "./bullets";
import { buildSummaryVariants } from "./variants";

export const SUMMARY_VERSION = "summary-v1";

/** Hash of the material inputs that make a cluster summary valid (members, headlines, sources, representative). */
export function computeSummaryMaterialHash(
  members: { id: string; title: string; sourceId: string; publishedAt?: string | null }[],
  representativeArticleId: string,
): string {
  const material = [...members]
    .map((m) => `${m.id}|${m.sourceId}|${m.title}|${m.publishedAt ?? ""}`)
    .sort()
    .join("\n");
  return sha256Hex(`${material}\nrep:${representativeArticleId}`).slice(0, 32);
}

/** Compose the deterministic summary line from distinct outlet names + representative headline. */
export function composeClusterSummary(sourceNames: string[], repTitle: string): string {
  const uniqueSources = [...new Set(sourceNames.filter(Boolean))];
  return `${uniqueSources.slice(0, 3).join(" and ")}${uniqueSources.length > 3 ? " and others" : ""} report: ${repTitle}`;
}

/** Regenerate a stale/current cluster summary and update its provenance (PRJ-5649). */
export function refreshClusterSummary(
  cluster: StoryCluster,
  members: Pick<Story, "id" | "title" | "sourceId" | "publishedAt">[],
  opts: { now?: Date; sourceNameBySource?: Record<string, string> } = {},
): StoryCluster {
  const now = opts.now ?? new Date();
  const rep = members.find((m) => m.id === cluster.representativeArticleId) ?? members[0];
  const repTitle = rep?.title ?? cluster.representativeHeadline;
  const sourceNames = members.length
    ? members.map((m) => opts.sourceNameBySource?.[m.sourceId] ?? m.sourceId)
    : cluster.sourceIds;
  return {
    ...cluster,
    summary: composeClusterSummary(sourceNames, repTitle),
    summaryAsOf: now.toISOString(),
    summaryVersion: SUMMARY_VERSION,
    summaryMaterialHash: computeSummaryMaterialHash(members, cluster.representativeArticleId),
    summaryStale: false,
    summaryStaleSince: null,
  };
}

export interface ClusterOptions {
  now?: Date;
  trustTierBySource?: Record<string, number>;
  ownershipTypeBySource?: Record<string, string>;
  sourceNameBySource?: Record<string, string>;
  windowHours?: number;
  threshold?: number;
}

interface WorkCluster {
  members: Story[];
  tokens: Set<string>;
  entities: Set<string>;
  firstMs: number;
  lastMs: number;
}

export function articleTokens(s: { title: string; excerpt?: string | null }): Set<string> {
  return new Set(tokenize(`${s.title} ${s.excerpt ?? ""}`));
}

export function articleTimeMs(s: Story): number {
  const p = s.publishedAt ? Date.parse(s.publishedAt) : NaN;
  if (Number.isFinite(p)) return p;
  const f = s.fetchedAt ? Date.parse(s.fetchedAt) : NaN;
  return Number.isFinite(f) ? f : Date.now();
}

function overlapCoefficient(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / Math.min(a.size, b.size);
}

export function similarityBetweenArticles(a: Story, b: Story): number {
  const tok = overlapCoefficient(articleTokens(a), articleTokens(b));
  const entA = extractEntitiesFromTexts([a.title, a.excerpt ?? ""]);
  const entB = extractEntitiesFromTexts([b.title, b.excerpt ?? ""]);
  const ent = entA.size === 0 && entB.size === 0 ? 0 : jaccard(entA, entB);
  const deltaH = Math.abs(articleTimeMs(a) - articleTimeMs(b)) / 3600_000;
  const timeProx = Math.exp(-deltaH / 12);
  return clamp(0.6 * tok + 0.25 * ent + 0.15 * timeProx, 0, 1);
}

function electRepresentative(members: Story[], trustTierBySource?: Record<string, number>): Story {
  const completeness = (s: Story) => (s.excerpt ? 1 : 0) + (s.author ? 1 : 0) + (s.publishedAt ? 1 : 0) + (s.guid ? 1 : 0);
  return [...members].sort((a, b) => {
    const ta = trustTierBySource?.[a.sourceId] ?? 3;
    const tb = trustTierBySource?.[b.sourceId] ?? 3;
    if (ta !== tb) return ta - tb;
    const ca = completeness(a);
    const cb = completeness(b);
    if (ca !== cb) return cb - ca;
    const pa = articleTimeMs(a);
    const pb = articleTimeMs(b);
    if (pa !== pb) return pa - pb;
    return a.id.localeCompare(b.id);
  })[0];
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function computeBiasDistribution(members: Story[]): StoryCluster["bias"] {
  const scores = members.map((m) => m.scores?.bias.score ?? 0);
  const sorted = [...scores].sort((a, b) => a - b);
  const median = percentile(sorted, 0.5);
  const min = sorted[0] ?? 0;
  const max = sorted[sorted.length - 1] ?? 0;
  const spread = sorted.length <= 1 ? 0 : clamp(Math.round(percentile(sorted, 0.9) - percentile(sorted, 0.1)), 0, 100);
  const bySource: Record<string, number> = {};
  for (const m of members) bySource[m.sourceId] = m.scores?.bias.score ?? 0;
  return { median: Math.round(median), min: Math.round(min), max: Math.round(max), spread, bySource };
}

const RESOLUTION_CUES = /\b(resigns?|resigned|confirmed|final|ends?|ended|settles?|settled|wins?|won|dies?|died|approved|rejected|cancelled|concluded|result|verdict|sentenced|appointed|elected|withdrawn|resolved)\b/i;

/** Derive cluster status from burst, update cadence and resolution signals (PRJ-5703). */
export function deriveClusterStatus(
  firstMs: number,
  lastMs: number,
  nowMs: number,
  distinctSources: number,
  members: Story[],
): { lifecycle: ClusterLifecycle; statusSince: string; statusSignals: NonNullable<StoryCluster["statusSignals"]> } {
  const ageFirst = nowMs - firstMs;
  const ageLast = nowMs - lastMs;
  const recentMembers = members.filter((m) => {
    const t = articleTimeMs(m);
    return nowMs - t <= 2 * 3600_000;
  }).length;
  const burstScore = clamp(Math.round(distinctSources * 16 + recentMembers * 22), 0, 100);
  const spanH = Math.max(1, (lastMs - firstMs) / 3600_000);
  const updateCadencePerHour = round2(members.length / spanH);
  const resolutionSignal = members.some((m) => RESOLUTION_CUES.test(m.title) || (m.excerpt ? RESOLUTION_CUES.test(m.excerpt) : false));
  let lifecycle: ClusterLifecycle;
  if (resolutionSignal && ageFirst > 2 * 3600_000 && ageFirst <= 7 * 86400_000 && ageLast <= 12 * 3600_000) {
    lifecycle = "settled";
  } else if (ageFirst <= 2 * 3600_000 || (distinctSources >= 3 && ageLast <= 2 * 3600_000) || (burstScore >= 75 && ageLast <= 2 * 3600_000)) {
    lifecycle = "breaking";
  } else if (ageLast <= 24 * 3600_000) {
    lifecycle = "developing";
  } else if (ageFirst <= 7 * 86400_000) {
    lifecycle = "settled";
  } else {
    lifecycle = "archived";
  }
  const sinceMs =
    lifecycle === "breaking"
      ? firstMs
      : lifecycle === "developing"
        ? lastMs
        : lifecycle === "settled"
          ? Math.max(lastMs, firstMs + (resolutionSignal ? 2 * 3600_000 : 24 * 3600_000))
          : lifecycle === "archived"
            ? firstMs + 7 * 86400_000
            : nowMs;
  return {
    lifecycle,
    statusSince: new Date(sinceMs).toISOString(),
    statusSignals: {
      burstScore,
      updateCadencePerHour,
      resolutionSignal,
      derivedFrom: "burst+cadence+resolution",
    },
  };
}

/**
 * Incremental-style online clustering within a time window (PRJ-5630, 5635).
 * Articles are processed in chronological order; each is assigned to the most similar existing
 * cluster above `threshold`, else starts a new cluster. Duplicates (`duplicateOf`) are excluded
 * from clustering and inherit their canonical's cluster.
 */
export function clusterStories(inputStories: Story[], opts: ClusterOptions = {}): { stories: Story[]; clusters: StoryCluster[] } {
  const now = opts.now ?? new Date();
  const windowMs = (opts.windowHours ?? 72) * 3600_000;
  const threshold = opts.threshold ?? 0.36;
  const stories = inputStories.map((s) => ({ ...s }));
  const active = stories
    .filter((s) => !s.duplicateOf && (s.lifecycle === "active" || s.lifecycle === "ingested"))
    .sort((a, b) => articleTimeMs(a) - articleTimeMs(b) || a.id.localeCompare(b.id));

  const work: WorkCluster[] = [];
  const storyClusterId = new Map<string, string>();

  for (const s of active) {
    const t = articleTimeMs(s);
    let best: { idx: number; sim: number } | null = null;
    for (let i = 0; i < work.length; i++) {
      const c = work[i];
      // window check against cluster first/last seen (allow ± window)
      if (t < c.firstMs - windowMs || t > c.lastMs + windowMs) continue;
      let sim = 0;
      for (const m of c.members) {
        const pair = similarityBetweenArticles(s, m);
        if (pair > sim) sim = pair;
      }
      if (sim >= threshold && (!best || sim > best.sim)) best = { idx: i, sim };
    }
    if (best) {
      const c = work[best.idx];
      c.members.push(s);
      c.firstMs = Math.min(c.firstMs, t);
      c.lastMs = Math.max(c.lastMs, t);
      for (const tok of articleTokens(s)) c.tokens.add(tok);
      for (const e of extractEntitiesFromTexts([s.title, s.excerpt ?? ""])) c.entities.add(e);
    } else {
      const tokens = articleTokens(s);
      work.push({
        members: [s],
        tokens,
        entities: extractEntitiesFromTexts([s.title, s.excerpt ?? ""]),
        firstMs: t,
        lastMs: t,
      });
    }
  }

  // Iteratively assign cluster IDs (based on earliest member id).
  for (const c of work) {
    c.members.sort((a, b) => articleTimeMs(a) - articleTimeMs(b) || a.id.localeCompare(b.id));
    const clusterId = idFromHash("cl", c.members[0].id, 12);
    for (const m of c.members) {
      m.clusterId = clusterId;
      storyClusterId.set(m.id, clusterId);
    }
  }

  // Assign duplicate cluster ids
  for (const s of stories) {
    if (s.duplicateOf) {
      const cid = storyClusterId.get(s.duplicateOf);
      if (cid) s.clusterId = cid;
    }
  }

  // Score each cluster with spread & distinct sources, then members with final spread.
  const clusters: StoryCluster[] = [];
  for (const c of work) {
    const distinctSourceIds = [...new Set(c.members.map((m) => m.sourceId))];
    const clusterId = c.members[0].clusterId!;
    const rep = electRepresentative(c.members, opts.trustTierBySource);
    // First pass bias distribution uses existing (or fresh) scores.
    for (const m of c.members) {
      if (!m.scores) {
        m.scores = scoreStory(
          {
            title: m.title,
            excerpt: m.excerpt,
            sourceId: m.sourceId,
            sourceName: opts.sourceNameBySource?.[m.sourceId],
            publishedAt: m.publishedAt,
            fetchedAt: m.fetchedAt,
            updatedAt: m.updatedAt,
            topics: m.topics,
            language: m.language,
            languageLowConfidence: m.languageLowConfidence,
          },
          now,
        );
      }
    }
    const biasDist = computeBiasDistribution(c.members);
    const spread = biasDist.spread;
    // Re-score members with spread & distinctSources (bias unchanged).
    for (const m of c.members) {
      m.scores = scoreStory(
        {
          title: m.title,
          excerpt: m.excerpt,
          sourceId: m.sourceId,
          sourceName: opts.sourceNameBySource?.[m.sourceId],
          publishedAt: m.publishedAt,
          fetchedAt: m.fetchedAt,
          updatedAt: m.updatedAt,
          topics: m.topics,
          clusterSpread: spread,
          distinctSources: distinctSourceIds.length,
          language: m.language,
          languageLowConfidence: m.languageLowConfidence,
        },
        now,
      );
    }
    const biasFinal = computeBiasDistribution(c.members);
    const scores = c.members.map((m) => m.scores!) as ScoreObject[];
    const maxOf = (fn: (s: ScoreObject) => number) => Math.max(...scores.map(fn));
    const virality = clamp(Math.round(maxOf((s) => s.virality.score) + 6 * (distinctSourceIds.length - 1)), 0, 100);
    const memeability = clamp(Math.round(maxOf((s) => s.memeability.score)), 0, 100);
    const freshness = clamp(Math.round(maxOf((s) => s.freshness.score)), 0, 100);
    const risk = clamp(Math.round(maxOf((s) => s.risk.score)), 0, 100);
    // Diversity counts independent owners (dated ownership graph) rather than raw outlet count (PRJ-5707):
    // sister titles under one owner collapse to a single independent voice.
    const ownerGroups = new Set(
      distinctSourceIds.map((id) => {
        const member = c.members.find((m) => m.sourceId === id);
        return inferOwnershipGroup({
          sourceId: id,
          sourceName: opts.sourceNameBySource?.[id],
          at: member?.publishedAt ?? member?.fetchedAt ?? now.toISOString(),
        }).groupId;
      }),
    );
    const independentOwners = ownerGroups.size;
    const diversity =
      distinctSourceIds.length <= 1
        ? 0
        : clamp(Math.round(20 * Math.min(3, independentOwners) + 15 * Math.min(3, Math.max(0, independentOwners - 1)) + biasFinal.spread), 0, 100);

    // cluster cohesion/avg pair similarity for confidence
    let pairSum = 0;
    let pairCount = 0;
    for (let i = 0; i < c.members.length; i++) {
      for (let j = i + 1; j < c.members.length; j++) {
        pairSum += similarityBetweenArticles(c.members[i], c.members[j]);
        pairCount++;
      }
    }
    const cohesion = pairCount ? pairSum / pairCount : 0.5;
    const confidence = round2(clamp(0.35 + 0.12 * (c.members.length - 1) + (distinctSourceIds.length > 1 ? 0.15 : 0) + cohesion * 0.2, 0.3, 0.95));

    const sourceNames = distinctSourceIds.map((id) => opts.sourceNameBySource?.[id] ?? opts.sourceNameBySource?.[c.members.find((m) => m.sourceId === id)!.sourceId] ?? id);
    const summary = composeClusterSummary(sourceNames, rep.title);
    const summaryMaterialHash = computeSummaryMaterialHash(c.members, rep.id);
    const summaryAsOf = now.toISOString();
    const bulletsAsOf = now.toISOString();
    const keyphrases = extractKeyphrases(
      c.members.map((m) => m.title),
      { max: 6, excludeTerms: [...distinctSourceIds, ...sourceNames, ...c.members.map((m) => m.feedId)] },
    );
    const topics = [...new Set(c.members.flatMap((m) => m.topics ?? []))];
    const topicCountMap = new Map<string, number>();
    for (const m of c.members) {
      const labels = m.topicLabels?.labels?.length
        ? m.topicLabels.labels.map((l) => l.topic)
        : (m.topics ?? []);
      for (const t of new Set(labels)) topicCountMap.set(t, (topicCountMap.get(t) ?? 0) + 1);
    }
    const topicCounts = [...topicCountMap.entries()]
      .map(([topic, count]) => ({ topic, count }))
      .sort((a, b) => b.count - a.count || a.topic.localeCompare(b.topic));
    const firstSeenAt = new Date(c.firstMs).toISOString();
    const lastSeenAt = new Date(c.lastMs).toISOString();
    const derived = deriveClusterStatus(c.firstMs, c.lastMs, now.getTime(), distinctSourceIds.length, c.members);

    // Source role weighting: primary > outlet > wire > aggregator > satire; combine with trust tier (PRJ-5790).
    const sourceRoles = distinctSourceIds.map((id) => {
      const inf = inferSourceRole({ sourceId: id, sourceName: opts.sourceNameBySource?.[id] });
      return { sourceId: id, role: inf.role, roleName: inf.roleName, weight: inf.weight, matched: inf.matched };
    });
    const bestTier = Math.min(...distinctSourceIds.map((id) => opts.trustTierBySource?.[id] ?? 3));
    const avgRoleWeight = sourceRoles.reduce((a, r) => a + r.weight, 0) / Math.max(1, sourceRoles.length);
    const authority = clamp(Math.round(0.6 * ((6 - bestTier) * 20) + 0.4 * avgRoleWeight * 100), 0, 100);
    const bullets = buildClusterBullets(
      { id: clusterId, lifecycle: derived.lifecycle, sourceIds: distinctSourceIds, representativeArticleId: rep.id },
      c.members,
      { sourceNameBySource: opts.sourceNameBySource },
    );
    const bulletsMaterialHash = computeBulletsMaterialHash(c.members, rep.id);
    const clusterBase = {
      id: clusterId,
      representativeHeadline: rep.title,
      representativeArticleId: rep.id,
      articleIds: c.members.map((m) => m.id),
      sourceIds: distinctSourceIds,
      firstSeenAt,
      lastSeenAt,
      topics,
      bias: biasFinal,
      scores: { virality, memeability, freshness, risk, diversity, authority },
      sourceRoles,
      lifecycle: derived.lifecycle,
      statusSince: derived.statusSince,
      statusSignals: derived.statusSignals,
      confidence,
      summary,
      summaryAsOf,
      summaryVersion: SUMMARY_VERSION,
      summaryMaterialHash,
      summaryStale: false,
      summaryStaleSince: null,
      keyphrases,
      topicCounts,
    };
    const summaryVariants = buildSummaryVariants({ story: rep, cluster: clusterBase, sourceNameBySource: opts.sourceNameBySource, now });
    clusters.push({
      ...clusterBase,
      bullets,
      bulletsAsOf,
      bulletsVersion: BULLETS_VERSION,
      bulletsMaterialHash,
      bulletsStale: false,
      bulletsStaleSince: null,
      summaryVariants,
    });
  }

  clusters.sort((a, b) => a.firstSeenAt.localeCompare(b.firstSeenAt) || a.id.localeCompare(b.id));
  return { stories, clusters };
}
