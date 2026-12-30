import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Story } from "@biaslens/shared";
import { buildEventFeatures, clusterStories, evaluateSameEvent, mergeCandidates, ruledOut, type SameEventGold } from "../src";

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`../../../fixtures/evals/${name}.json`, import.meta.url), "utf8"));
const pairs = fixture("lookalike-stories") as { apart: { rule: string; a: string; b: string }[]; together: { a: string; b: string }[] };
const now = new Date("2026-12-28T12:00:00Z");
const story = (id: string, title: string, excerpt = "") =>
  ({ id, sourceId: `o-${id}`, feedId: "f", title, excerpt, url: `https://example.com/${id}`, canonicalUrl: `https://example.com/${id}`, publishedAt: "2026-12-28T10:00:00Z", fetchedAt: "2026-12-28T10:00:00Z", language: "en", topics: [], lifecycle: "active", contentHash: id, simhash: "0", duplicateOf: null, rights: {} }) as unknown as Story;
const group = (...stories: Story[]) => clusterStories(stories, { now });

describe("stories that only look alike (PRJ-5632)", () => {
  it.each(pairs.apart)("keeps apart by $rule: $a", ({ rule, a, b }) => {
    const { clusters } = group(story("a", a), story("b", b));
    expect(clusters).toHaveLength(2);
    // Each side says which rule stopped it, and what differed.
    for (const c of clusters) {
      const other = clusters.find((x) => x !== c)!;
      expect(c.grouping!.keptApart).toMatchObject([{ clusterId: other.id, storyId: c.articleIds[0], rule }]);
      expect(c.grouping!.keptApart![0].ours).not.toEqual(c.grouping!.keptApart![0].theirs);
    }
    // Nor are they suggested to a reviewer.
    const apart = [{ ...story("a", a), clusterId: "cl_a" }, { ...story("b", b), clusterId: "cl_b" }];
    expect(mergeCandidates(apart, { now })).toEqual([]);
  });

  it.each(pairs.together)("still joins: $a", ({ a, b }) => {
    const { clusters } = group(story("a", a), story("b", b));
    expect(clusters).toHaveLength(1);
    expect(clusters[0].grouping!.keptApart).toBeUndefined();
  });

  it("never rules out a pair labelled as one event", () => {
    const gold = fixture("same-event-gold") as SameEventGold;
    for (const items of Object.values(gold.sets)) {
      const f = buildEventFeatures(items.map((x) => ({ title: x.title, excerpt: x.excerptWords })), (i) => Date.parse(items[i].at));
      for (let i = 0; i < items.length; i++)
        for (let j = i + 1; j < items.length; j++) if (items[i].event && items[i].event === items[j].event) expect(ruledOut(f[i], [f[j]]), `${items[i].title} | ${items[j].title}`).toBeNull();
    }
    expect(evaluateSameEvent(gold.sets.check).recall).toBeGreaterThanOrEqual(0.759);
  }, 40_000);

  it("keeps a victim's age and a suspect's age from splitting one story", () => {
    const f = buildEventFeatures([story("a", "Man arrested after police discover body of woman, 92, in Cooma"), story("b", "Woman, 52, charged with murder after body found in Cooma freezer")], () => 0);
    expect(ruledOut(f[0], [f[1]])).toBeNull();
  });

  it("leaves a group a person put together as it is", () => {
    const [a, b] = [story("a", pairs.apart[0].a), story("b", pairs.apart[0].b)];
    expect(clusterStories([a, b], { now, assigned: new Map([["a", "cl_x"], ["b", "cl_x"]]) }).clusters).toHaveLength(1);
  });
});
