/**
 * Breaking-news burst detection: independent-source velocity vs topic baseline, priority
 * promotion with burst score/sources/first-seen and automatic decay (PRJ-5637).
 * Deterministic/offline; single-source spam never promotes.
 */
export const BURST_DETECTION_VERSION = "burst-detection-v1";

export interface BurstArticle {
  id: string;
  sourceId: string;
  publishedAt: string;
}

export interface BurstClusterInput {
  clusterId: string;
  topic: string;
  firstSeenAt?: string | null;
  articles: BurstArticle[];
}

export interface BurstPolicy {
  version: string;
  windowMinutes: number;
  minIndependentSources: number;
  baselineArticlesPerHour: number;
  baselineMultiplier: number;
  decayMinutes: number;
  minBurstScore: number;
}

export function resolveBurstPolicy(env: Record<string, string | undefined> = {}): BurstPolicy {
  const n = (key: string, fallback: number, min: number, max: number) => {
    const raw = env[key];
    if (raw === undefined || raw === "") return fallback;
    const v = Number(raw);
    return Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
  };
  return {
    version: BURST_DETECTION_VERSION,
    windowMinutes: Math.floor(n("BURST_WINDOW_MINUTES", 30, 5, 240)),
    minIndependentSources: Math.floor(n("BURST_MIN_SOURCES", 3, 2, 20)),
    baselineArticlesPerHour: n("BURST_BASELINE_PER_HOUR", 2, 0.1, 100),
    baselineMultiplier: n("BURST_BASELINE_MULTIPLIER", 2, 1, 10),
    decayMinutes: Math.floor(n("BURST_DECAY_MINUTES", 120, 10, 1440)),
    minBurstScore: n("BURST_MIN_SCORE", 50, 0, 100),
  };
}

export interface BurstAssessment {
  version: string;
  clusterId: string;
  topic: string;
  promoted: boolean;
  lifecycle: "breaking" | "decayed" | "normal";
  burstScore: number;
  independentSources: number;
  sourceIds: string[];
  articleCountInWindow: number;
  velocityPerHour: number;
  topicBaselinePerHour: number;
  baselineRatio: number;
  firstSeenAt: string | null;
  promotedAt: string | null;
  expiresAt: string | null;
  decayed: boolean;
  reasons: string[];
  confidence: number;
  provenance: { version: string; ruleVersion: string; evaluatedAt: string; inputHash: string; policy: BurstPolicy };
  notes: string[];
}

/**
 * Evaluate all clusters at `now`: >=minIndependentSources distinct sources publishing within
 * window AND velocity above topic baseline promote to breaking; after decayMinutes the
 * promotion expires automatically (idempotent pure evaluation).
 */
export function evaluateBreakingBursts(input: {
  clusters: BurstClusterInput[];
  now?: Date;
  env?: Record<string, string | undefined>;
  policy?: BurstPolicy;
  topicBaselinePerHour?: Record<string, number>;
  excludeArticleIds?: string[];
}): { version: string; generatedAt: string; policy: BurstPolicy; assessments: BurstAssessment[]; promotedClusterIds: string[] } {
  const now = input.now ?? new Date();
  const policy = input.policy ?? resolveBurstPolicy(input.env ?? {});
  const nowMs = now.getTime();
  const excluded = new Set(input.excludeArticleIds ?? []);
  const assessments = input.clusters.map((c) => {
    const arts = c.articles
      .filter((a) => !excluded.has(a.id))
      .filter((a) => Number.isFinite(Date.parse(a.publishedAt)))
      .sort((a, b) => Date.parse(a.publishedAt) - Date.parse(b.publishedAt) || a.id.localeCompare(b.id));
    const inWindow = arts.filter((a) => nowMs - Date.parse(a.publishedAt) <= policy.windowMinutes * 60_000 && Date.parse(a.publishedAt) <= nowMs);
    const sources = [...new Set(inWindow.map((a) => a.sourceId))].sort();
    const baseline = Math.max(0.1, input.topicBaselinePerHour?.[c.topic] ?? policy.baselineArticlesPerHour);
    const velocity = inWindow.length / (policy.windowMinutes / 60);
    const baselineRatio = Math.round((velocity / baseline) * 100) / 100;
    const firstSeen = c.firstSeenAt ?? (arts[0]?.publishedAt ?? null);
    const firstWindow = inWindow[0] ?? null;
    const promotedAt = firstWindow && sources.length >= policy.minIndependentSources ? firstWindow.publishedAt : null;
    const expiresAt = promotedAt ? new Date(Date.parse(promotedAt) + policy.decayMinutes * 60_000).toISOString() : null;
    const expired = expiresAt !== null && nowMs > Date.parse(expiresAt);
    const sourcesScore = Math.min(100, sources.length * 25);
    const velocityScore = Math.min(100, baselineRatio * 25);
    const burstScore = Math.round(Math.min(100, 0.55 * sourcesScore + 0.45 * velocityScore));
    const reasons: string[] = [];
    let promoted = false;
    let lifecycle: BurstAssessment["lifecycle"] = "normal";
    if (sources.length < policy.minIndependentSources) {
      reasons.push(sources.length <= 1 ? "single_source_spam_blocked" : "insufficient_independent_sources");
    } else if (baselineRatio < policy.baselineMultiplier) {
      reasons.push("below_topic_baseline_multiplier");
    } else if (burstScore < policy.minBurstScore) {
      reasons.push("burst_score_below_threshold");
    } else if (expired) {
      reasons.push("burst_promotion_decayed");
      lifecycle = "decayed";
    } else {
      promoted = true;
      lifecycle = "breaking";
      reasons.push(`independent_sources_${sources.length}>=${policy.minIndependentSources}`, `velocity_${baselineRatio}x_baseline`);
    }
    return {
      version: BURST_DETECTION_VERSION,
      clusterId: c.clusterId,
      topic: c.topic,
      promoted,
      lifecycle,
      burstScore,
      independentSources: sources.length,
      sourceIds: sources,
      articleCountInWindow: inWindow.length,
      velocityPerHour: Math.round(velocity * 100) / 100,
      topicBaselinePerHour: baseline,
      baselineRatio,
      firstSeenAt: firstSeen,
      promotedAt: promoted ? promotedAt : null,
      expiresAt: promoted ? expiresAt : null,
      decayed: expired && sources.length >= policy.minIndependentSources,
      reasons,
      confidence: promoted ? Math.min(0.98, Math.round((0.55 + 0.1 * sources.length) * 100) / 100) : 0.6,
      provenance: {
        version: BURST_DETECTION_VERSION,
        ruleVersion: "independent-source velocity vs topic baseline + decay",
        evaluatedAt: now.toISOString(),
        inputHash: `${c.clusterId}|${arts.length}|${sources.join(",")}|${now.toISOString().slice(0, 16)}`,
        policy,
      },
      notes: ["Promotion requires multiple independent sources; single-source spam never triggers breaking.", "Promotion decays automatically after decayMinutes unless re-evaluated with fresh burst velocity."],
    };
  });
  return {
    version: BURST_DETECTION_VERSION,
    generatedAt: now.toISOString(),
    policy,
    assessments,
    promotedClusterIds: assessments.filter((a) => a.promoted).map((a) => a.clusterId).sort(),
  };
}
