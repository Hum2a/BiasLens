import { describe, expect, it } from "vitest";
import { SOURCE_REGISTRY_SEED, type Feed } from "@biaslens/shared";
import { selectDueFeeds, type FeedSyncState } from "../src/scheduler";

const HOUR = 3_600_000;
const START = Date.parse("2027-01-01T06:00:00Z");

/** Runs the real scheduler three times a day and reports how long feeds wait between reads (PRJ-6143). */
function simulate(feedCount: number, days: number, maxFeeds: number, fairAcrossSources: boolean) {
  const base = SOURCE_REGISTRY_SEED.feeds.find((f) => f.enabled)!;
  // One outlet in ten has five feeds. Priorities 1 to 5, as in the registry.
  const feeds: Feed[] = Array.from({ length: feedCount }, (_, i) => ({ ...base, id: `f${i}`, sourceId: i % 2 ? `big${Math.floor(i / 10)}` : `s${i}`, priority: 1 + (i % 5) }));
  const states: Record<string, FeedSyncState> = {};
  const longestWait = new Map<string, number>();
  let now = START;
  for (let run = 0; run < days * 3; run++, now += 8 * HOUR) {
    for (const { feed } of selectDueFeeds({ ...SOURCE_REGISTRY_SEED, feeds }, states, new Date(now), { maxFeeds, fairAcrossSources })) {
      const last = states[feed.id]?.lastSuccessAt;
      longestWait.set(feed.id, Math.max(longestWait.get(feed.id) ?? 0, last ? now - Date.parse(last) : now - START));
      states[feed.id] = { feedId: feed.id, lastSuccessAt: new Date(now).toISOString() };
    }
  }
  for (const f of feeds) longestWait.set(f.id, Math.max(longestWait.get(f.id) ?? 0, now - (states[f.id] ? Date.parse(states[f.id]!.lastSuccessAt!) : START)));
  return { neverRead: feeds.filter((f) => !states[f.id]).length, longestDays: Math.round((Math.max(...longestWait.values()) / 24 / HOUR) * 10) / 10 };
}

describe("reading more feeds than one update can take (PRJ-6143)", () => {
  for (const fair of [false, true]) {
    it(`never leaves a feed unread, whatever its priority (${fair ? "shared between outlets" : "by priority"})`, () => {
      const r = [simulate(100, 30, 50, fair), simulate(1000, 60, 50, fair), simulate(10_000, 9, 1000, fair)];
      expect(r.map((x) => x.neverRead)).toEqual([0, 0, 0]);
      // Days the unluckiest feed waited with 100, 1,000 and 10,000 feeds. Quoted in docs/ops/CAPACITY_REPORT.md.
      expect(r.map((x) => x.longestDays)).toEqual(fair ? [4, 9.3, 5.3] : [3, 9.3, 5.3]);
    });
  }
});
