/** Source lifecycle: stale detection/auto-disable alerting and retention/deletion planning (PRJ-5601, PRJ-5606). */
import type { Feed, Story, StoryCluster } from "./schemas";
import type { RawArchiveRecord } from "./archive";

export const SOURCE_LIFECYCLE_VERSION = "source-lifecycle-v1";
export const DEFAULT_FEED_AUTO_DISABLE_FAILURES = 5;
/** Updates are up to 10 hours apart, so a shorter limit would flag every feed every night. */
export const DEFAULT_FEED_STALE_ALERT_HOURS = 13;
export const DEFAULT_ARTICLE_RETENTION_DAYS = 180;
export const DEFAULT_RAW_ARCHIVE_RETENTION_DAYS = 30;
export const LICENCE_REVIEW_DAYS = 14;

export interface FeedLifecycleState {
  lastSuccessAt?: string | null;
  lastErrorAt?: string | null;
  lastErrorClass?: string | null;
  consecutiveFailures?: number;
  autoDisabledAt?: string | null;
  autoDisabledReason?: string | null;
}

export interface FeedLifecycleAssessment {
  feedId: string;
  status: "ok" | "stale" | "auto_disabled" | "licence_expired" | "disabled";
  staleHours: number | null;
  failures: number;
  stopPolling: boolean;
  flagStoredItems: boolean;
  shouldAutoDisable: boolean;
  alerts: { code: "feed_stale" | "feed_auto_disabled" | "licence_expired" | "licence_expiring"; severity: "info" | "warning" | "critical"; message: string }[];
}

/** Assess a feed's stale/expired/auto-disable state and alert codes from registry + sync state (PRJ-5601). */
export function assessFeedLifecycle(
  feed: Feed,
  state: FeedLifecycleState | undefined,
  now: Date,
  opts: { autoDisableFailures?: number; staleAlertHours?: number } = {},
): FeedLifecycleAssessment {
  const autoDisableFailures = opts.autoDisableFailures ?? DEFAULT_FEED_AUTO_DISABLE_FAILURES;
  const staleAlertHours = opts.staleAlertHours ?? DEFAULT_FEED_STALE_ALERT_HOURS;
  const alerts: FeedLifecycleAssessment["alerts"] = [];
  const failures = state?.consecutiveFailures ?? 0;
  const lastSuccessMs = state?.lastSuccessAt ? Date.parse(state.lastSuccessAt) : NaN;
  const staleHours = Number.isFinite(lastSuccessMs) ? Math.max(0, Math.round(((now.getTime() - lastSuccessMs) / 3600_000) * 100) / 100) : null;
  const expiryMs = feed.licenceExpiresAt ? Date.parse(feed.licenceExpiresAt) : NaN;
  const licenceExpired = Number.isFinite(expiryMs) && expiryMs <= now.getTime();
  const licenceExpiring = Number.isFinite(expiryMs) && expiryMs > now.getTime() && expiryMs - now.getTime() <= LICENCE_REVIEW_DAYS * 86_400_000;
  if (licenceExpired) alerts.push({ code: "licence_expired", severity: "critical", message: `Feed ${feed.id} licence expired at ${feed.licenceExpiresAt}; polling stopped and stored items flagged for retention review.` });
  else if (licenceExpiring) alerts.push({ code: "licence_expiring", severity: "warning", message: `Feed ${feed.id} licence expires within ${LICENCE_REVIEW_DAYS} days (${feed.licenceExpiresAt}).` });
  if (state?.autoDisabledAt) alerts.push({ code: "feed_auto_disabled", severity: "critical", message: `Feed ${feed.id} auto-disabled at ${state.autoDisabledAt}: ${state.autoDisabledReason ?? "failure threshold"}.` });
  else if (failures >= autoDisableFailures) alerts.push({ code: "feed_auto_disabled", severity: "critical", message: `Feed ${feed.id} reached ${failures} consecutive failures (threshold ${autoDisableFailures}) and is auto-disabled.` });
  if (staleHours !== null && staleHours >= staleAlertHours) alerts.push({ code: "feed_stale", severity: "warning", message: `Feed ${feed.id} has been stale for ${staleHours}h (threshold ${staleAlertHours}h).` });
  if (!feed.enabled) {
    return { feedId: feed.id, status: "disabled", staleHours, failures, stopPolling: true, flagStoredItems: false, shouldAutoDisable: false, alerts };
  }
  if (licenceExpired) {
    return { feedId: feed.id, status: "licence_expired", staleHours, failures, stopPolling: true, flagStoredItems: true, shouldAutoDisable: false, alerts };
  }
  if (state?.autoDisabledAt) {
    return { feedId: feed.id, status: "auto_disabled", staleHours, failures, stopPolling: true, flagStoredItems: true, shouldAutoDisable: false, alerts };
  }
  const shouldAutoDisable = failures >= autoDisableFailures;
  if (shouldAutoDisable) {
    return { feedId: feed.id, status: "auto_disabled", staleHours, failures, stopPolling: true, flagStoredItems: true, shouldAutoDisable: true, alerts };
  }
  if (staleHours !== null && staleHours >= staleAlertHours) {
    return { feedId: feed.id, status: "stale", staleHours, failures, stopPolling: false, flagStoredItems: false, shouldAutoDisable: false, alerts };
  }
  return { feedId: feed.id, status: "ok", staleHours, failures, stopPolling: false, flagStoredItems: false, shouldAutoDisable: false, alerts };
}

export interface RetentionPlan {
  version: string;
  generatedAt: string;
  policy: { articleRetentionDays: number; rawArchiveRetentionDays: number; licenceReviewDays: number };
  stopPollingFeedIds: string[];
  flaggedForReviewStoryIds: string[];
  purgeStoryIds: string[];
  expiredRawArchiveHashes: string[];
  alerts: { code: "licence_expired" | "licence_expiring" | "article_expired" | "raw_archive_expired" | "takedown_purge"; targetId: string; message: string }[];
  summary: { stopPolling: number; flaggedForReview: number; purgedStories: number; expiredRawArchives: number };
}

/** Plan polling-stop, retention review flags, purge candidates and raw-archive expiry from registry + stored data (PRJ-5606). */
export function evaluateRetentionPlan(input: {
  feeds: Feed[];
  stories: Story[];
  clusters?: Pick<StoryCluster, "id" | "lifecycle" | "articleIds">[];
  rawArchive?: RawArchiveRecord[];
  feedStates?: Record<string, FeedLifecycleState>;
  now: Date;
  opts?: { articleRetentionDays?: number; rawArchiveRetentionDays?: number };
}): RetentionPlan {
  const now = input.now;
  const articleDays = input.opts?.articleRetentionDays ?? DEFAULT_ARTICLE_RETENTION_DAYS;
  const rawDays = input.opts?.rawArchiveRetentionDays ?? DEFAULT_RAW_ARCHIVE_RETENTION_DAYS;
  const stopPollingFeedIds: string[] = [];
  const reviewSourceIds = new Set<string>();
  const alerts: RetentionPlan["alerts"] = [];
  for (const feed of input.feeds) {
    const assessment = assessFeedLifecycle(feed, input.feedStates?.[feed.id], now);
    const stop = assessment.stopPolling || (feed.licenceExpiresAt ? Date.parse(feed.licenceExpiresAt) <= now.getTime() : false);
    if (stop) stopPollingFeedIds.push(feed.id);
    if (assessment.flagStoredItems || stop) reviewSourceIds.add(feed.sourceId);
    for (const a of assessment.alerts) if (a.code === "licence_expired" || a.code === "licence_expiring") alerts.push({ code: a.code, targetId: feed.id, message: a.message });
  }
  const takedownClusterIds = new Set((input.clusters ?? []).filter((c) => c.lifecycle === "takedown").map((c) => c.id));
  const takedownStoryIds = new Set<string>();
  for (const c of input.clusters ?? []) {
    if (c.lifecycle === "takedown") for (const id of c.articleIds ?? []) takedownStoryIds.add(id);
  }
  const flaggedForReviewStoryIds: string[] = [];
  const purgeSet = new Set<string>();
  for (const s of input.stories) {
    const taken = s.lifecycle === "takedown" || (s.clusterId ? takedownClusterIds.has(s.clusterId) : false) || takedownStoryIds.has(s.id);
    if (taken) {
      purgeSet.add(s.id);
      alerts.push({ code: "takedown_purge", targetId: s.id, message: `Story ${s.id} is taken down; purge derived content/handoffs and retain minimal audit.` });
      continue;
    }
    if (reviewSourceIds.has(s.sourceId)) flaggedForReviewStoryIds.push(s.id);
    const ageRef = s.publishedAt ?? s.fetchedAt;
    const ageMs = Number.isFinite(Date.parse(ageRef)) ? now.getTime() - Date.parse(ageRef) : 0;
    if (ageMs > articleDays * 86_400_000) {
      purgeSet.add(s.id);
      alerts.push({ code: "article_expired", targetId: s.id, message: `Story ${s.id} older than ${articleDays} days retention window.` });
    }
  }
  const expiredRawArchiveHashes: string[] = [];
  for (const r of input.rawArchive ?? []) {
    const byExpires = r.expiresAt ? Date.parse(r.expiresAt) <= now.getTime() : false;
    const fetchedMs = Date.parse(r.fetchedAt);
    const byAge = Number.isFinite(fetchedMs) && now.getTime() - fetchedMs > rawDays * 86_400_000;
    if (byExpires || byAge) {
      expiredRawArchiveHashes.push(r.contentHash);
      alerts.push({ code: "raw_archive_expired", targetId: r.contentHash, message: `Raw archive ${r.contentHash} exceeds ${rawDays}d retention and must be deleted.` });
    }
  }
  const purgeStoryIds = [...purgeSet].sort();
  return {
    version: SOURCE_LIFECYCLE_VERSION,
    generatedAt: now.toISOString(),
    policy: { articleRetentionDays: articleDays, rawArchiveRetentionDays: rawDays, licenceReviewDays: LICENCE_REVIEW_DAYS },
    stopPollingFeedIds: [...new Set(stopPollingFeedIds)].sort(),
    flaggedForReviewStoryIds: [...new Set(flaggedForReviewStoryIds)].sort(),
    purgeStoryIds,
    expiredRawArchiveHashes: [...new Set(expiredRawArchiveHashes)].sort(),
    alerts,
    summary: { stopPolling: new Set(stopPollingFeedIds).size, flaggedForReview: new Set(flaggedForReviewStoryIds).size, purgedStories: purgeStoryIds.length, expiredRawArchives: new Set(expiredRawArchiveHashes).size },
  };
}
