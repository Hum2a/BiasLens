/** Fair global fetcher queue ordering across sources (PRJ-5509). */

export const FETCH_QUEUE_VERSION = "fair-fetch-queue-v2";

export interface QueueFeedLike {
  feed: { id: string; sourceId: string; priority: number };
  overdueMs: number;
}

export interface FairQueueOptions {
  maxFeeds?: number;
  /** Optional per-source selection cap per cycle (undefined = round-robin only, no hard cap). */
  maxPerSource?: number;
}

export interface FairQueueStats {
  version: string;
  totalDue: number;
  selected: number;
  sources: number;
  sourcesWithSelected: number;
  selectedBySource: Record<string, number>;
  skippedByMaxFeeds: number;
  skippedByMaxPerSource: number;
  rounds: number;
}

export interface FairQueueResult<T> {
  items: T[];
  stats: FairQueueStats;
}

const DAY_MS = 86_400_000;

/**
 * A feed's priority, raised by one level for each day it has waited (PRJ-6143). Without this, once more feeds are due
 * than one update may read, those with the lowest priority are never read at all.
 */
export function waitingPriority(item: QueueFeedLike): number {
  return item.feed.priority - Math.floor(item.overdueMs / DAY_MS);
}

/**
 * Order due items fairly across sources:
 * - groups feeds by sourceId; within a source, priority (raised by waiting) then overdue then id;
 * - each round serves one feed per eligible source (sorted by next feed priority, overdue, sourceId),
 *   so a source with many feeds cannot starve other sources;
 * - repeats rounds until maxFeeds is reached or every source is exhausted;
 * - optional maxPerSource caps selections per source per cycle.
 */
export function orderFairQueue<T extends QueueFeedLike>(items: T[], opts: FairQueueOptions = {}): FairQueueResult<T> {
  const maxPerSource = opts.maxPerSource === undefined ? undefined : Math.max(1, Math.floor(opts.maxPerSource));
  const maxFeeds = opts.maxFeeds === undefined ? Number.POSITIVE_INFINITY : Math.max(0, Math.floor(opts.maxFeeds));
  const bySource = new Map<string, T[]>();
  for (const item of items) {
    const list = bySource.get(item.feed.sourceId) ?? [];
    list.push(item);
    bySource.set(item.feed.sourceId, list);
  }
  for (const list of bySource.values()) {
    list.sort((a, b) => waitingPriority(a) - waitingPriority(b) || b.overdueMs - a.overdueMs || a.feed.id.localeCompare(b.feed.id));
  }
  const queues = [...bySource.entries()].map(([sourceId, list]) => ({ sourceId, list, index: 0, selected: 0 }));
  const selected: T[] = [];
  const selectedBySource: Record<string, number> = {};
  let rounds = 0;
  let skippedByMaxFeeds = 0;
  let skippedByMaxPerSource = 0;
  while (selected.length < maxFeeds) {
    const eligible = queues
      .filter((q) => q.index < q.list.length && (maxPerSource === undefined || q.selected < maxPerSource))
      .sort((a, b) => {
        const af = a.list[a.index];
        const bf = b.list[b.index];
        return waitingPriority(af) - waitingPriority(bf) || bf.overdueMs - af.overdueMs || a.sourceId.localeCompare(b.sourceId);
      });
    if (eligible.length === 0) break;
    rounds++;
    for (const q of eligible) {
      if (selected.length >= maxFeeds) break;
      const item = q.list[q.index];
      q.index++;
      q.selected++;
      selected.push(item);
      selectedBySource[q.sourceId] = (selectedBySource[q.sourceId] ?? 0) + 1;
    }
  }
  for (const q of queues) {
    const remaining = q.list.length - q.index;
    if (remaining <= 0) continue;
    if (maxPerSource !== undefined && q.selected >= maxPerSource) skippedByMaxPerSource += remaining;
    else skippedByMaxFeeds += remaining;
  }
  return {
    items: selected,
    stats: {
      version: FETCH_QUEUE_VERSION,
      totalDue: items.length,
      selected: selected.length,
      sources: queues.length,
      sourcesWithSelected: Object.keys(selectedBySource).length,
      selectedBySource,
      skippedByMaxFeeds,
      skippedByMaxPerSource,
      rounds,
    },
  };
}
