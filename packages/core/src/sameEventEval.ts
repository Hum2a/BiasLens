/** Scores grouping against hand-labelled headlines (PRJ-6079). `unrelated` counts wrong pairs that are not even the same wider story. */
import type { Story } from "@biaslens/shared";
import { clusterStories } from "./cluster";
import { mergeCandidates } from "./eventMatch";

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
  sets: Record<"tuning" | "check" | "unseen", SameEventGoldItem[]>;
}

export const SAME_EVENT_FLOOR = { tuning: { precision: 0.95, recall: 0.55, unrelated: 0 }, check: { precision: 0.95, recall: 0.55, unrelated: 1 }, unseen: { precision: 0.75, recall: 0.75, unrelated: 0 } };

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

/** With `repair`, scores the groups as they would be if a reviewer accepted every suggested merge (PRJ-5631). */
export function evaluateSameEvent(items: SameEventGoldItem[], opts: { repair?: boolean } = {}) {
  const now = new Date(items[items.length - 1].at);
  const started = performance.now();
  const { stories, clusters } = clusterStories(goldStories(items), { now });
  const ms = performance.now() - started;
  let merges = 0;
  for (let next = opts.repair ? mergeCandidates(stories, { now, limit: 1 })[0] : undefined; next; next = mergeCandidates(stories, { now, limit: 1 })[0]) {
    const [into, from] = next.clusterIds;
    for (const s of stories) if (s.clusterId === from) s.clusterId = into;
    merges++;
  }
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
  const precision = share(found, found + wrong.length);
  const recall = share(found, found + missed.length);
  return {
    stories: items.length,
    merges,
    found,
    wrong,
    missed,
    unrelated,
    precision,
    recall,
    f1: share(2 * precision * recall, precision + recall),
    largestGroup: Math.max(...clusters.map((c) => c.articleIds.length)),
    msPerStory: Math.round((ms / items.length) * 100) / 100,
  };
}
