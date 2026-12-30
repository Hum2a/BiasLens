import type { Feed, SourceRegistry } from "@biaslens/shared";
import { resolveAdaptiveCadence, resolveAdaptiveCadencePolicy, type AdaptiveCadencePolicy, type CadenceBand } from "./adaptiveCadence";
import { orderFairQueue, waitingPriority } from "./fetchQueue";

export interface FeedSyncState {
  feedId: string;
  etag?: string | null;
  lastModified?: string | null;
  lastSuccessAt?: string | null;
  lastErrorAt?: string | null;
  lastErrorClass?: string | null;
  lastStatus?: string | null;
  lastItems?: number | null;
  consecutiveFailures?: number;
  /** Auto-disabled by failure threshold/stale policy until admin re-enables (PRJ-5601). */
  autoDisabledAt?: string | null;
  autoDisabledReason?: string | null;
  /** Final URL after redirects and redirect hop count for feed-URL review (PRJ-5505). */
  finalUrl?: string | null;
  redirectCount?: number | null;
  /** Estimated source item velocity from the last successful poll, items/hour (PRJ-5507). */
  itemsPerHour?: number | null;
}

export interface SchedulerOptions {
  maxFeeds?: number;
  forceAll?: boolean;
  /** Cap failure backoff at this many minutes (default 60). */
  maxBackoffMinutes?: number;
  /** Include feeds auto-disabled by failure threshold (admin replay/force paths only). */
  includeAutoDisabled?: boolean;
  /** Use source-velocity adaptive cadence (PRJ-5507); off by default for deterministic legacy scheduling. */
  adaptiveCadence?: boolean;
  adaptivePolicy?: AdaptiveCadencePolicy;
  /** Round-robin across sources so one source cannot hog the cycle (PRJ-5509). */
  fairAcrossSources?: boolean;
  /** Optional per-source cap per cycle when fairAcrossSources is enabled. */
  maxPerSource?: number;
}

export interface DueFeed {
  feed: Feed;
  dueAt: string;
  overdueMs: number;
  backoffMinutes: number;
  /** Adaptive cadence metadata when adaptiveCadence is enabled (PRJ-5507). */
  baseCadenceMinutes?: number;
  effectiveCadenceMinutes?: number;
  cadenceBand?: CadenceBand;
  cadenceReason?: string;
  itemsPerHour?: number | null;
}

/**
 * Select feeds due for polling (PRJ-6074): honours per-feed cadence, priority, failure backoff and a cap.
 * Priority: lower number first, one level higher for each day of waiting, then most overdue, then oldest last attempt, then id — deterministic and fair.
 */
export function selectDueFeeds(
  registry: SourceRegistry,
  states: Record<string, FeedSyncState> = {},
  now: Date = new Date(),
  opts: SchedulerOptions = {},
): DueFeed[] {
  const nowMs = now.getTime();
  const maxBackoffMin = opts.maxBackoffMinutes ?? 60;
  const maxFeeds = Math.max(0, opts.maxFeeds ?? 50);
  const adaptivePolicy = opts.adaptiveCadence ? opts.adaptivePolicy ?? resolveAdaptiveCadencePolicy() : null;
  const due: DueFeed[] = [];

  for (const feed of registry.feeds) {
    if (!feed.enabled) continue;
    const st = states[feed.id];
    if (st?.autoDisabledAt && !opts.includeAutoDisabled) continue;
    if (feed.licenceExpiresAt && Number.isFinite(Date.parse(feed.licenceExpiresAt)) && Date.parse(feed.licenceExpiresAt) <= nowMs) continue;
    const lastAttempts = [st?.lastSuccessAt, st?.lastErrorAt].filter((x): x is string => Boolean(x)).map((x) => Date.parse(x)).filter(Number.isFinite);
    const lastAttemptMs = lastAttempts.length ? Math.max(...lastAttempts) : null;
    const neverPolled = lastAttemptMs === null;
    const failures = st?.consecutiveFailures ?? 0;
    const adaptive = adaptivePolicy ? resolveAdaptiveCadence(feed, st ?? { feedId: feed.id }, adaptivePolicy) : null;
    const effectiveCadence = adaptive?.effectiveCadenceMinutes ?? feed.cadenceMinutes;
    const backoffMinutes = failures > 0 ? Math.min(maxBackoffMin, effectiveCadence * Math.pow(2, Math.min(failures, 5))) : 0;
    const intervalMs = (effectiveCadence + backoffMinutes) * 60_000;
    const dueAtMs = lastAttemptMs === null ? nowMs : lastAttemptMs + intervalMs;
    const isDue = opts.forceAll || lastAttemptMs === null || nowMs >= dueAtMs;
    if (!isDue) continue;
    due.push({
      feed,
      dueAt: new Date(dueAtMs).toISOString(),
      // Never-polled feeds are highest priority so a tight maxFeeds cap cannot starve newly enabled sources.
      overdueMs: neverPolled ? Number.MAX_SAFE_INTEGER : Math.max(0, nowMs - Math.max(lastAttemptMs!, dueAtMs - intervalMs)),
      backoffMinutes,
      ...(adaptive
        ? {
            baseCadenceMinutes: adaptive.baseCadenceMinutes,
            effectiveCadenceMinutes: adaptive.effectiveCadenceMinutes,
            cadenceBand: adaptive.band,
            cadenceReason: adaptive.reason,
            itemsPerHour: adaptive.itemsPerHour,
          }
        : {}),
    });
  }

  if (opts.fairAcrossSources) {
    return orderFairQueue(due, { maxFeeds, ...(opts.maxPerSource !== undefined ? { maxPerSource: opts.maxPerSource } : {}) }).items;
  }
  due.sort((a, b) => {
    if (waitingPriority(a) !== waitingPriority(b)) return waitingPriority(a) - waitingPriority(b);
    if (b.overdueMs !== a.overdueMs) return b.overdueMs - a.overdueMs;
    if (a.feed.id !== b.feed.id) return a.feed.id.localeCompare(b.feed.id);
    return 0;
  });
  return due.slice(0, maxFeeds);
}
