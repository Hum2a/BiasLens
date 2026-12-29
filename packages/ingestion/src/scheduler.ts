import type { Feed, SourceRegistry } from "@biaslens/shared";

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
}

export interface SchedulerOptions {
  maxFeeds?: number;
  forceAll?: boolean;
  /** Cap failure backoff at this many minutes (default 60). */
  maxBackoffMinutes?: number;
  /** Include feeds auto-disabled by failure threshold (admin replay/force paths only). */
  includeAutoDisabled?: boolean;
}

export interface DueFeed {
  feed: Feed;
  dueAt: string;
  overdueMs: number;
  backoffMinutes: number;
}

/**
 * Select feeds due for polling (PRJ-6074): honours per-feed cadence, priority, failure backoff and a cap.
 * Priority: lower number first, then most overdue, then oldest last attempt, then id — deterministic and fair.
 */
export function selectDueFeeds(
  registry: SourceRegistry,
  states: Record<string, FeedSyncState> = {},
  now: Date = new Date(),
  opts: SchedulerOptions = {},
): DueFeed[] {
  const nowMs = now.getTime();
  const maxBackoffMin = opts.maxBackoffMinutes ?? 60;
  const maxFeeds = opts.maxFeeds ?? 50;
  const due: DueFeed[] = [];

  for (const feed of registry.feeds) {
    if (!feed.enabled) continue;
    const st = states[feed.id];
    if (st?.autoDisabledAt && !opts.includeAutoDisabled) continue;
    if (feed.licenceExpiresAt && Number.isFinite(Date.parse(feed.licenceExpiresAt)) && Date.parse(feed.licenceExpiresAt) <= nowMs) continue;
    const lastAttempts = [st?.lastSuccessAt, st?.lastErrorAt].filter((x): x is string => Boolean(x)).map((x) => Date.parse(x)).filter(Number.isFinite);
    const lastAttemptMs = lastAttempts.length ? Math.max(...lastAttempts) : null;
    const failures = st?.consecutiveFailures ?? 0;
    const backoffMinutes = failures > 0 ? Math.min(maxBackoffMin, feed.cadenceMinutes * Math.pow(2, Math.min(failures, 5))) : 0;
    const intervalMs = (feed.cadenceMinutes + backoffMinutes) * 60_000;
    const dueAtMs = lastAttemptMs === null ? nowMs : lastAttemptMs + intervalMs;
    const isDue = opts.forceAll || lastAttemptMs === null || nowMs >= dueAtMs;
    if (!isDue) continue;
    due.push({
      feed,
      dueAt: new Date(dueAtMs).toISOString(),
      overdueMs: Math.max(0, nowMs - Math.max(lastAttemptMs ?? nowMs, dueAtMs - intervalMs)),
      backoffMinutes,
    });
  }

  due.sort((a, b) => {
    if (a.feed.priority !== b.feed.priority) return a.feed.priority - b.feed.priority;
    if (b.overdueMs !== a.overdueMs) return b.overdueMs - a.overdueMs;
    if (a.feed.id !== b.feed.id) return a.feed.id.localeCompare(b.feed.id);
    return 0;
  });
  return due.slice(0, Math.max(0, maxFeeds));
}
