import { describe, expect, it } from "vitest";
import type { Story, StoryCluster } from "@biaslens/shared";
import { evaluateStoryInterest, filterStoriesByInterest } from "@biaslens/core";

const now = "2026-12-30T08:00:00.000Z";
function makeStory(id: string, title: string, extra: Partial<Story> = {}): Story {
  return {
    id,
    sourceId: "bbc-news",
    feedId: "bbc-news-top-rss",
    title,
    excerpt: extra.excerpt ?? "Summary text for the story.",
    url: "https://example.com/" + id,
    canonicalUrl: "https://example.com/" + id,
    guid: null,
    author: null,
    publishedAt: now,
    fetchedAt: now,
    updatedAt: null,
    language: "en",
    topics: extra.topics ?? ["general"],
    entities: [],
    rights: { licenceStatus: "open_feed", excerptLimit: 280, imageRights: "none", paywall: false, attributionText: "BBC News" },
    contentHash: "hash_" + id,
    simhash: "0",
    clusterId: "cl_" + id,
    duplicateOf: null,
    lifecycle: "active",
    ...extra,
  } as Story;
}

function makeCluster(id: string, articleIds: string[], sourceIds: string[]): StoryCluster {
  return {
    id,
    representativeHeadline: "Headline",
    representativeArticleId: articleIds[0],
    articleIds,
    sourceIds,
    firstSeenAt: now,
    lastSeenAt: now,
    topics: ["general"],
    bias: { min: 0, max: 0, median: 0, spread: 0, bySource: {} },
    lifecycle: "developing",
    confidence: 0.7,
    summary: "summary",
  } as unknown as StoryCluster;
}

describe("pre-save interestingness filter", () => {
  it("drops obvious filler (lottery, horoscopes, Wordle, shopping deals, listings)", () => {
    const filler = [
      makeStory("f1", "EuroMillions results: Winning lottery and Thunderball numbers for Tuesday"),
      makeStory("f2", "Daily horoscope for December 30: what the zodiac signs hold today"),
      makeStory("f3", "Wordle hints and answers for today's puzzle #1290"),
      makeStory("f4", "Best Boxing Day deals: save 40% on headphones and discount codes"),
      makeStory("f5", "Where to catch the fireworks in your city this New Year's Eve"),
    ];
    for (const s of filler) {
      const ev = evaluateStoryInterest(s, { distinctSources: 1, minScore: 40 });
      expect(ev.keep, s.title).toBe(false);
      expect(ev.reason, s.title).toBe("filler");
    }
  });

  it("keeps significant neutral hard news even with neutral sentiment", () => {
    const hardNews = [
      makeStory("h1", "New 2027 rates for Universal Credit, state pension and PIP shared by DWP", { sourceId: "the-independent", topics: ["uk", "economy"] }),
      makeStory("h2", "Bank of England holds interest rates at 4.5% as ONS publishes inflation figures", { sourceId: "bbc-news", topics: ["economy"] }),
      makeStory("h3", "Parliament debates NHS waiting list funding bill in the Commons", { sourceId: "the-guardian", topics: ["politics", "health"] }),
    ];
    for (const s of hardNews) {
      const ev = evaluateStoryInterest(s, { distinctSources: 1, minScore: 40 });
      expect(ev.keep, s.title).toBe(true);
      expect(ev.hardNews, s.title).toBe(true);
    }
  });

  it("keeps multi-outlet coverage for bias comparison while still dropping hard filler", () => {
    const s1 = makeStory("m1", "Local council updates parking rules for town centre", { sourceId: "bbc-news", clusterId: "cl_multi" });
    const s2 = makeStory("m2", "Town centre parking rules updated by local council", { sourceId: "sky-news", clusterId: "cl_multi" });
    const lotto = makeStory("l1", "EuroMillions results: Winning lottery numbers tonight", { sourceId: "the-independent", clusterId: "cl_lotto" });
    const clMulti = makeCluster("cl_multi", ["m1", "m2"], ["bbc-news", "sky-news"]);
    const clLotto = makeCluster("cl_lotto", ["l1"], ["the-independent", "bbc-news"]);

    const res = filterStoriesByInterest([s1, s2, lotto], [clMulti, clLotto], { enabled: true, minScore: 40, maxStoriesPerRun: 100 });
    expect(res.stories.map((s) => s.id)).toEqual(["m1", "m2"]);
    expect(res.clusters.map((c) => c.id)).toEqual(["cl_multi"]);
    expect(res.stats.evaluated).toBe(3);
    expect(res.stats.kept).toBe(2);
    expect(res.stats.dropped).toBe(1);
    expect(res.stats.droppedByReason.filler).toBe(1);
  });

  it("enforces configurable per-run cap and records aggregate run_cap drops", () => {
    const stories = Array.from({ length: 5 }, (_, i) =>
      makeStory(`s${i}`, `Parliament passes major NHS budget reform package ${i}`, { topics: ["politics", "health"] }),
    );
    const clusters = stories.map((s) => makeCluster(`cl_${s.id}`, [s.id], ["bbc-news"]));
    const res = filterStoriesByInterest(stories, clusters, { enabled: true, minScore: 35, maxStoriesPerRun: 2 });
    expect(res.stories).toHaveLength(2);
    expect(res.stats.kept).toBe(2);
    expect(res.stats.dropped).toBe(3);
    expect(res.stats.droppedByReason.run_cap).toBe(3);
    expect(res.cappedFeedIds).toEqual(["bbc-news-top-rss"]);
  });

  it("gives the per-run places to new stories, not to ones already stored", () => {
    const stories = Array.from({ length: 6 }, (_, i) => makeStory(`s${i}`, `Parliament passes major NHS budget reform package ${i}`, { topics: ["politics", "health"] }));
    const dull = makeStory("dull", "A quiet afternoon in the garden with friends");
    const all = [...stories, dull];
    const res = filterStoriesByInterest(all, all.map((s) => makeCluster(`cl_${s.id}`, [s.id], ["bbc-news"])), { minScore: 40, maxStoriesPerRun: 2 }, { isStored: (s) => ["s0", "s1", "s2", "dull"].includes(s.id) });
    expect(res.stories.map((s) => s.id)).toEqual(["s0", "s1", "s2", "s3", "s4", "dull"]);
    expect(res.stats.droppedByReason).toEqual({ filler: 0, low_score: 0, run_cap: 1, too_old: 0 });
  });

  it("keeps the monthly US jobs figures, even on a full update", () => {
    const jobs = makeStory("jobs", "Nov. payroll employment (-6,000) essentially unchanged; jobless rate (4.0%) changes little", { sourceId: "bls", feedId: "bls-jobs-atom", publishedAt: "2026-12-04T12:57:35.779Z" });
    const news = Array.from({ length: 5 }, (_, i) => makeStory(`n${i}`, `Prime Minister calls general election vote ${i}`));
    const r = filterStoriesByInterest([...news, jobs], [], { maxStoriesPerRun: 2 }, { oldestIso: "2026-12-01T00:00:00.000Z" });
    expect(r.stories.map((s) => s.id)).toContain("jobs");
    expect(r.stories).toHaveLength(3);
  });

  it("keeps recent official releases whatever their score, and leaves out stories past retention", () => {
    const dry = "Index of Private Housing Rental Prices: methods note";
    const all = [
      makeStory("ons", dry, { sourceId: "ons", feedId: "ons-releases-rss" }),
      makeStory("bbc", "A quiet afternoon in the garden with friends"),
      makeStory("old", "Parliament passes major NHS budget reform package", { sourceId: "who", feedId: "who-news-rss", publishedAt: "2019-11-28T11:54:47.000Z", topics: ["politics"] }),
    ];
    const res = filterStoriesByInterest(all, all.map((s) => makeCluster(`cl_${s.id}`, [s.id], [s.sourceId])), { minScore: 40, maxStoriesPerRun: 1 }, { oldestIso: "2026-11-30T08:00:00.000Z" });
    expect(res.stories.map((s) => s.id)).toEqual(["ons"]);
    expect(res.clusters.map((c) => c.id)).toEqual(["cl_ons"]);
    expect(res.stats.droppedByReason).toEqual({ filler: 0, low_score: 1, run_cap: 0, too_old: 1 });
  });
});
