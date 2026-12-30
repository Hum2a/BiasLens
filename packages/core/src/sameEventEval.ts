/** Scores grouping against hand-labelled headlines (PRJ-6079). `unrelated` counts wrong pairs that are not even the same wider story. */
import type { Story } from "@biaslens/shared";
import { clusterStories } from "./cluster";

export interface SameEventGoldItem {
  id: string;
  source: string;
  url: string;
  at: string;
  title: string;
  /** Excerpt words in alphabetical order: enough to match on, without storing the publisher's text. */
  excerptWords: string;
  /** `story/event`. Two items with the same value must be grouped. */
  event?: string;
  /** Part of a wider story but no labelled event. Grouping it with that story is neither right nor wrong. */
  story?: string;
  /** Covers several events, such as a news round-up. Not scored. */
  skip?: boolean;
}
export interface SameEventGold {
  version: string;
  sets: Record<"tuning" | "check", SameEventGoldItem[]>;
}

export const SAME_EVENT_FLOOR = { tuning: { precision: 0.7, recall: 0.15, unrelated: 0 }, check: { precision: 0.95, recall: 0.55, unrelated: 1 } };

export function goldStories(items: SameEventGoldItem[]): Story[] {
  return items.map(
    (x) =>
      ({
        id: x.id, sourceId: x.source, feedId: "gold", title: x.title, excerpt: x.excerptWords, url: x.url, canonicalUrl: x.url, publishedAt: x.at, fetchedAt: x.at,
        language: "en", topics: [], lifecycle: "active", contentHash: x.id, simhash: "0", duplicateOf: null, rights: {},
      }) as unknown as Story,
  );
}

const wider = (x: SameEventGoldItem) => x.story ?? x.event?.split("/")[0];

function expected(a: SameEventGoldItem, b: SameEventGoldItem): "together" | "apart" | "either" {
  if (a.skip || b.skip) return "either";
  if (a.event && b.event) return a.event === b.event ? "together" : "apart";
  return wider(a) && wider(a) === wider(b) ? "either" : "apart";
}

export function evaluateSameEvent(items: SameEventGoldItem[]) {
  const started = performance.now();
  const { stories, clusters } = clusterStories(goldStories(items), { now: new Date(items[items.length - 1].at) });
  const ms = performance.now() - started;
  const groupOf = new Map(stories.map((s) => [s.id, s.clusterId]));
  let found = 0;
  let unrelated = 0;
  const wrong: [string, string][] = [];
  const missed: [string, string][] = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const together = groupOf.get(items[i].id) === groupOf.get(items[j].id);
      const want = expected(items[i], items[j]);
      if (want === "together") together ? found++ : missed.push([items[i].title, items[j].title]);
      else if (want === "apart" && together) {
        wrong.push([items[i].title, items[j].title]);
        if (!wider(items[i]) || wider(items[i]) !== wider(items[j])) unrelated++;
      }
    }
  }
  const share = (n: number, of: number) => Math.round((n / (of || 1)) * 1000) / 1000;
  return {
    stories: items.length,
    found,
    wrong,
    missed,
    unrelated,
    precision: share(found, found + wrong.length),
    recall: share(found, found + missed.length),
    largestGroup: Math.max(...clusters.map((c) => c.articleIds.length)),
    msPerStory: Math.round((ms / items.length) * 100) / 100,
  };
}
