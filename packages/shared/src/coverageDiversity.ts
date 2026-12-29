/** Coverage diversity metrics dashboard: exposure by outlet/topic/geography/viewpoint + drift & feed-loss alerts (PRJ-6193). */
export const COVERAGE_DIVERSITY_VERSION = "coverage-diversity-v1";

export interface DiversityPolicy {
  windowDays: number;
  baselineDays: number;
  topOutletShareWarn: number;
  geographyShareWarn: number;
  viewpointShareWarn: number;
  driftDeltaWarn: number;
  minSample: number;
}

function envNum(env: Record<string, string | undefined>, key: string, def: number): number {
  const n = Number(env[key]);
  return Number.isFinite(n) && n > 0 ? n : def;
}

export function resolveDiversityPolicy(env: Record<string, string | undefined> = {}): DiversityPolicy {
  return {
    windowDays: Math.max(1, Math.floor(envNum(env, "DIVERSITY_WINDOW_DAYS", 7))),
    baselineDays: Math.max(1, Math.floor(envNum(env, "DIVERSITY_BASELINE_DAYS", 7))),
    topOutletShareWarn: Math.min(1, envNum(env, "DIVERSITY_TOP_OUTLET_SHARE_WARN", 0.45)),
    geographyShareWarn: Math.min(1, envNum(env, "DIVERSITY_GEOGRAPHY_SHARE_WARN", 0.7)),
    viewpointShareWarn: Math.min(1, envNum(env, "DIVERSITY_VIEWPOINT_SHARE_WARN", 0.75)),
    driftDeltaWarn: Math.min(1, envNum(env, "DIVERSITY_DRIFT_DELTA_WARN", 0.25)),
    minSample: Math.max(1, Math.floor(envNum(env, "DIVERSITY_MIN_SAMPLE", 5))),
  };
}

export interface DiversityStory {
  id: string;
  sourceId: string;
  topics: string[];
  lifecycle?: string;
  publishedAt?: string | null;
  fetchedAt?: string;
  firstSeenAt?: string;
  geo?: { storyCountry?: string | null; publisherCountry?: string; publisherRegion?: string } | null;
  scores?: { bias?: { score?: number; label?: string } } | null;
}

export interface DiversityFeed {
  id: string;
  sourceId: string;
  enabled: boolean;
}

export interface DiversityFeedState {
  lastStatus?: string | null;
  consecutiveFailures?: number;
  lastSuccessAt?: string | null;
  lastErrorAt?: string | null;
  lastErrorClass?: string | null;
}

export interface DiversityAlert {
  code: "feed_loss" | "outlet_concentration" | "geography_concentration" | "viewpoint_imbalance" | "exposure_drift" | "low_sample";
  severity: "info" | "warning" | "critical";
  message: string;
  dimension?: string;
  key?: string;
  value?: number;
  threshold?: number;
}

export interface ExposureRow {
  key: string;
  count: number;
  share: number;
}

export interface DiversityDrift {
  dimension: "outlet" | "topic" | "geography" | "viewpoint";
  key: string;
  currentShare: number;
  baselineShare: number;
  delta: number;
}

export interface CoverageDiversityReport {
  version: string;
  generatedAt: string;
  window: { currentFrom: string; currentTo: string; baselineFrom: string; baselineTo: string; windowDays: number; baselineDays: number };
  policy: DiversityPolicy;
  health: { windowStories: number; baselineStories: number; sourcesRepresented: number; enabledFeeds: number; simulatedFeedLoss: string | null };
  exposure: { byOutlet: ExposureRow[]; byTopic: ExposureRow[]; byGeography: ExposureRow[]; byViewpoint: ExposureRow[] };
  summary: { topOutlet: ExposureRow | null; topGeography: ExposureRow | null; topViewpoint: ExposureRow | null; topTopic: ExposureRow | null };
  drifts: DiversityDrift[];
  alerts: DiversityAlert[];
  feedLoss: { downFeedIds: string[]; downSourceIds: string[]; simulatedSourceId: string | null };
  review: { cadence: "weekly"; rule: string };
}

export function leanBandForBias(score: number | undefined | null): "left" | "centre" | "right" | "unknown" {
  if (score === undefined || score === null || !Number.isFinite(score)) return "unknown";
  if (score <= -20) return "left";
  if (score >= 20) return "right";
  return "centre";
}

function exposure(keys: string[]): ExposureRow[] {
  const counts = new Map<string, number>();
  for (const k of keys) counts.set(k, (counts.get(k) ?? 0) + 1);
  const total = keys.length || 1;
  return [...counts.entries()]
    .map(([key, count]) => ({ key, count, share: Math.round((count / total) * 1000) / 1000 }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
}

function storyTime(s: DiversityStory): number {
  const raw = s.publishedAt ?? s.fetchedAt ?? s.firstSeenAt ?? "";
  const t = Date.parse(raw);
  return Number.isFinite(t) ? t : NaN;
}

function storyGeo(s: DiversityStory): string {
  return s.geo?.storyCountry || s.geo?.publisherCountry || "unknown";
}

/** Compute exposure share by outlet/topic/geography/viewpoint, drift vs previous window, and feed-loss/concentration alerts. */
export function computeCoverageDiversity(input: {
  stories: DiversityStory[];
  feeds: DiversityFeed[];
  feedStates?: Record<string, DiversityFeedState>;
  now: Date;
  policy?: Partial<DiversityPolicy>;
  simulateFeedLoss?: string | null;
}): CoverageDiversityReport {
  const base = resolveDiversityPolicy();
  const policy: DiversityPolicy = { ...base, ...(input.policy ?? {}) };
  const nowMs = input.now.getTime();
  const windowMs = policy.windowDays * 86_400_000;
  const baselineMs = policy.baselineDays * 86_400_000;
  const currentFrom = nowMs - windowMs;
  const baselineFrom = currentFrom - baselineMs;
  const simulated = input.simulateFeedLoss && input.simulateFeedLoss.trim() ? input.simulateFeedLoss.trim() : null;

  const live = input.stories.filter((s) => s.lifecycle !== "quarantined" && s.lifecycle !== "takedown");
  const withoutSimulated = simulated ? live.filter((s) => s.sourceId !== simulated) : live;
  const currentStories = withoutSimulated.filter((s) => {
    const t = storyTime(s);
    return Number.isFinite(t) && t >= currentFrom && t <= nowMs;
  });
  const baselineStories = withoutSimulated.filter((s) => {
    const t = storyTime(s);
    return Number.isFinite(t) && t >= baselineFrom && t < currentFrom;
  });
  const keysOf = {
    outlet: (s: DiversityStory) => s.sourceId,
    topic: (s: DiversityStory) => (s.topics?.length ? s.topics : ["untagged"])[0],
    geography: (s: DiversityStory) => storyGeo(s),
    viewpoint: (s: DiversityStory) => leanBandForBias(s.scores?.bias?.score),
  };
  const byOutlet = exposure(currentStories.map(keysOf.outlet));
  const byTopic = exposure(currentStories.map(keysOf.topic));
  const byGeography = exposure(currentStories.map(keysOf.geography));
  const byViewpoint = exposure(currentStories.map(keysOf.viewpoint));
  const baselineOutlet = exposure(baselineStories.map(keysOf.outlet));
  const baselineTopic = exposure(baselineStories.map(keysOf.topic));
  const baselineGeography = exposure(baselineStories.map(keysOf.geography));
  const baselineViewpoint = exposure(baselineStories.map(keysOf.viewpoint));

  const drifts: DiversityDrift[] = [];
  const addDrift = (dimension: DiversityDrift["dimension"], cur: ExposureRow[], prev: ExposureRow[]) => {
    const keys = new Set([...cur.map((r) => r.key), ...prev.map((r) => r.key)]);
    for (const key of keys) {
      const c = cur.find((r) => r.key === key)?.share ?? 0;
      const b = prev.find((r) => r.key === key)?.share ?? 0;
      const delta = Math.round((c - b) * 1000) / 1000;
      if (Math.abs(delta) >= policy.driftDeltaWarn) drifts.push({ dimension, key, currentShare: c, baselineShare: b, delta });
    }
  };
  addDrift("outlet", byOutlet, baselineOutlet);
  addDrift("topic", byTopic, baselineTopic);
  addDrift("geography", byGeography, baselineGeography);
  addDrift("viewpoint", byViewpoint, baselineViewpoint);
  drifts.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || a.dimension.localeCompare(b.dimension) || a.key.localeCompare(b.key));

  // Feed-loss detection: enabled feeds with repeated errors (last error newer than last success) or explicit simulation.
  const states = input.feedStates ?? {};
  const downFeedIds: string[] = [];
  const downSourceIds = new Set<string>();
  for (const f of input.feeds) {
    if (!f.enabled) continue;
    const st = states[f.id];
    if (!st) continue;
    const errMoreRecent = st.lastErrorAt && (!st.lastSuccessAt || st.lastErrorAt > st.lastSuccessAt);
    if ((st.lastStatus === "error" || st.lastStatus === "robots_disallowed") && ((st.consecutiveFailures ?? 0) >= 2 || errMoreRecent)) {
      downFeedIds.push(f.id);
      downSourceIds.add(f.sourceId);
    }
  }
  if (simulated) downSourceIds.add(simulated);
  const alerts: DiversityAlert[] = [];
  if (simulated) {
    alerts.push({
      code: "feed_loss",
      severity: "warning",
      message: `Simulated feed loss for source ${simulated}: stories from this source are excluded; exposure was recomputed without it.`,
      dimension: "outlet",
      key: simulated,
      value: byOutlet.find((r) => r.key === simulated)?.share ?? 0,
    });
  }
  for (const sid of downSourceIds) {
    if (sid === simulated) continue;
    const sourceFeedIds = input.feeds.filter((f) => f.sourceId === sid && f.enabled).map((f) => f.id);
    const failures = Math.max(0, ...sourceFeedIds.map((id) => states[id]?.consecutiveFailures ?? 0));
    alerts.push({
      code: "feed_loss",
      severity: failures >= 3 ? "critical" : "warning",
      message: `Feed failure detected for source ${sid} (${sourceFeedIds.length} enabled feed(s), ${failures} consecutive failure(s)); source coverage may be missing from exposure metrics.`,
      dimension: "outlet",
      key: sid,
      value: byOutlet.find((r) => r.key === sid)?.share ?? 0,
    });
  }
  if (currentStories.length < policy.minSample) {
    alerts.push({
      code: "low_sample",
      severity: "info",
      message: `Only ${currentStories.length} story/stories in the last ${policy.windowDays} day(s); exposure shares and alerts have wide uncertainty (min sample ${policy.minSample}).`,
      value: currentStories.length,
      threshold: policy.minSample,
    });
  }
  const topOutlet = byOutlet[0] ?? null;
  if (topOutlet && currentStories.length >= policy.minSample) {
    if (topOutlet.share > policy.topOutletShareWarn) {
      alerts.push({ code: "outlet_concentration", severity: "warning", message: `Outlet ${topOutlet.key} accounts for ${Math.round(topOutlet.share * 100)}% of window stories (threshold ${Math.round(policy.topOutletShareWarn * 100)}%).`, dimension: "outlet", key: topOutlet.key, value: topOutlet.share, threshold: policy.topOutletShareWarn });
    }
    const topGeo = byGeography[0];
    if (topGeo && topGeo.share > policy.geographyShareWarn) {
      alerts.push({ code: "geography_concentration", severity: "warning", message: `Geography ${topGeo.key} accounts for ${Math.round(topGeo.share * 100)}% of window stories (threshold ${Math.round(policy.geographyShareWarn * 100)}%).`, dimension: "geography", key: topGeo.key, value: topGeo.share, threshold: policy.geographyShareWarn });
    }
    const topView = byViewpoint[0];
    if (topView && topView.share > policy.viewpointShareWarn) {
      alerts.push({ code: "viewpoint_imbalance", severity: "warning", message: `Viewpoint band ${topView.key} accounts for ${Math.round(topView.share * 100)}% of window stories (threshold ${Math.round(policy.viewpointShareWarn * 100)}%).`, dimension: "viewpoint", key: topView.key, value: topView.share, threshold: policy.viewpointShareWarn });
    }
  }
  for (const d of drifts) {
    alerts.push({
      code: "exposure_drift",
      severity: d.delta > 0 ? "warning" : "info",
      message: `${d.dimension} ${d.key} share changed by ${d.delta >= 0 ? "+" : ""}${Math.round(d.delta * 100)}pp vs previous ${policy.baselineDays}-day window (now ${Math.round(d.currentShare * 100)}%, baseline ${Math.round(d.baselineShare * 100)}%).`,
      dimension: d.dimension,
      key: d.key,
      value: d.delta,
      threshold: policy.driftDeltaWarn,
    });
  }
  return {
    version: COVERAGE_DIVERSITY_VERSION,
    generatedAt: input.now.toISOString(),
    window: {
      currentFrom: new Date(currentFrom).toISOString(),
      currentTo: new Date(nowMs).toISOString(),
      baselineFrom: new Date(baselineFrom).toISOString(),
      baselineTo: new Date(currentFrom).toISOString(),
      windowDays: policy.windowDays,
      baselineDays: policy.baselineDays,
    },
    policy,
    health: {
      windowStories: currentStories.length,
      baselineStories: baselineStories.length,
      sourcesRepresented: byOutlet.length,
      enabledFeeds: input.feeds.filter((f) => f.enabled).length,
      simulatedFeedLoss: simulated,
    },
    exposure: { byOutlet, byTopic, byGeography, byViewpoint },
    summary: {
      topOutlet,
      topGeography: byGeography[0] ?? null,
      topViewpoint: byViewpoint[0] ?? null,
      topTopic: byTopic[0] ?? null,
    },
    drifts,
    alerts,
    feedLoss: { downFeedIds: downFeedIds.sort(), downSourceIds: [...downSourceIds].sort(), simulatedSourceId: simulated },
    review: { cadence: "weekly", rule: "Review exposure and alerts weekly; log the review via POST /api/v1/admin/diversity/review (audit event diversity.review_logged)." },
  };
}
