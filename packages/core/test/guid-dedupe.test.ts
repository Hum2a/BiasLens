import { describe, expect, it } from "vitest";
import { SOURCE_REGISTRY_SEED, type Feed, type FeedItem, type Publisher } from "@biaslens/shared";
import { buildDedupeKeys, dedupeStories, normalizeArticle, runPipeline } from "../src/index";

const NOW = new Date("2026-12-28T12:30:00Z");
const bbcFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;
const bbcBizFeed: Feed = { ...SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-business-rss") ?? bbcFeed, id: "bbc-news-business-rss" };
const bbcPub = SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === "bbc-news")!;
const guardianFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "guardian-world-rss")!;
const guardianPub = SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === "the-guardian")!;

function item(overrides: Partial<FeedItem> = {}): FeedItem {
  return {
    title: "Council approves new transport plan for the city region",
    url: "https://www.bbc.co.uk/news/uk-transport-plan",
    excerpt: "Councillors approved the new transport plan after a lengthy debate.",
    publishedAt: "2026-12-28T10:00:00Z",
    updatedAt: null,
    guid: "transport-plan-2026-1",
    author: "Staff",
    categories: ["Politics"],
    language: "en",
    ...overrides,
  };
}

describe("GUID stability and cross-feed deduplication keys (PRJ-5590)", () => {
  it("keeps one scored story when two feeds of an outlet carry it under different guids", () => {
    const res = runPipeline([{ item: item({ guid: "plan#0" }), feed: bbcFeed, publisher: bbcPub }, { item: item({ guid: "plan#1" }), feed: bbcBizFeed, publisher: bbcPub }], { now: NOW, publishers: [bbcPub] });
    expect(res.stories).toHaveLength(1);
    expect(res.stories[0].scores).toBeTruthy();
    expect(res.stories[0].duplicateOf ?? null).toBeNull();
  });

  it("scores a stored story that was saved without scores, even if no feed repeats it", () => {
    const [stored] = runPipeline([{ item: item(), feed: bbcFeed, publisher: bbcPub }], { now: NOW, publishers: [bbcPub] }).stories;
    const { scores: _gone, ...bare } = stored;
    const res = runPipeline([], { now: NOW, publishers: [bbcPub], recent: [bare] });
    expect(res.stories.map((s) => [s.id, Boolean(s.scores)])).toEqual([[stored.id, true]]);
  });

  it("derives deterministic source+guid, URL and title+date keys", () => {
    const a = normalizeArticle({ item: item(), feed: bbcFeed, publisher: bbcPub }, { now: NOW })!;
    const b = normalizeArticle({ item: item(), feed: bbcFeed, publisher: bbcPub }, { now: NOW })!;
    expect(a.id).toBe(b.id);
    expect(a.dedupeKeys).toEqual(b.dedupeKeys);
    expect(a.dedupeKeys!.guid).toMatch(/^g:[a-f0-9]{32}$/);
    expect(a.dedupeKeys!.url).toMatch(/^u:[a-f0-9]{32}$/);
    expect(a.dedupeKeys!.titleDate).toMatch(/^t:[a-f0-9]{32}$/);
    // Tracking params do not change any key
    const tracked = normalizeArticle({ item: item({ url: "https://www.bbc.co.uk/news/uk-transport-plan?utm_source=x&fbclid=abc" }), feed: bbcFeed, publisher: bbcPub }, { now: NOW })!;
    expect(tracked.id).toBe(a.id);
    expect(tracked.dedupeKeys!.url).toBe(a.dedupeKeys!.url);
  });

  it("prefers source-scoped GUID over URL so story ids survive URL changes", () => {
    const original = normalizeArticle({ item: item(), feed: bbcFeed, publisher: bbcPub }, { now: NOW })!;
    const moved = normalizeArticle({ item: item({ url: "https://www.bbc.co.uk/news/uk-transport-plan-renamed-slug" }), feed: bbcFeed, publisher: bbcPub }, { now: NOW })!;
    expect(moved.id).toBe(original.id);
    expect(moved.dedupeKeys!.guid).toBe(original.dedupeKeys!.guid);
    expect(moved.dedupeKeys!.url).not.toBe(original.dedupeKeys!.url);
    // Same GUID on another publisher is a different story identity (source-scoped), but cross-source keys still collapse syndication.
    const otherPublisher = normalizeArticle({ item: item({ title: "Council approves new transport plan for the city region" }), feed: guardianFeed, publisher: guardianPub }, { now: NOW })!;
    expect(otherPublisher.id).not.toBe(original.id);
    expect(otherPublisher.dedupeKeys!.guid).not.toBe(original.dedupeKeys!.guid);
    expect(otherPublisher.dedupeKeys!.titleDate).toBe(original.dedupeKeys!.titleDate);
  });

  it("falls back to canonical URL when the feed provides no guid", () => {
    const noGuid = normalizeArticle({ item: item({ guid: null }), feed: bbcFeed, publisher: bbcPub }, { now: NOW })!;
    expect(noGuid.dedupeKeys!.guid).toBeNull();
    expect(noGuid.dedupeKeys!.url).toMatch(/^u:/);
    const changedTitle = normalizeArticle({ item: item({ guid: null, title: "Completely different headline about the plan" }), feed: bbcFeed, publisher: bbcPub }, { now: NOW })!;
    expect(changedTitle.id).toBe(noGuid.id); // identity follows canonical URL when no guid
  });

  it("collapses the same GUID across two feeds of one publisher even with different URLs/text", () => {
    const fromWorld = normalizeArticle({ item: item(), feed: bbcFeed, publisher: bbcPub }, { now: NOW })!;
    const fromBiz = normalizeArticle(
      {
        item: item({
          url: "https://www.bbc.co.uk/news/business-transport-plan-2026",
          title: "Transport plan approved: what it means for business",
          excerpt: "Business groups welcomed the transport plan approved by councillors.",
        }),
        feed: bbcBizFeed,
        publisher: bbcPub,
      },
      { now: NOW },
    )!;
    expect(fromWorld.id).toBe(fromBiz.id); // same publisher + guid => same id even though URL/title/excerpt differ
    expect(fromWorld.dedupeKeys!.guid).toBe(fromBiz.dedupeKeys!.guid);
    expect(fromWorld.dedupeKeys!.url).not.toBe(fromBiz.dedupeKeys!.url);
    // Two feeds of the same publisher carrying the same GUID collapse to a single pipeline story/cluster:
    const feedB: Feed = { ...bbcFeed, id: "bbc-news-extra-feed" };
    const pipeline = runPipeline(
      [
        { item: item({ url: "https://www.bbc.co.uk/news/uk-transport-plan" }), feed: bbcFeed, publisher: bbcPub },
        { item: item({ url: "https://www.bbc.co.uk/news/uk-transport-plan-alt", title: "Council approves new transport plan for the city region", updatedAt: "2026-12-28T11:00:00Z" }), feed: feedB, publisher: bbcPub },
      ],
      { now: NOW, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds },
    );
    // Both normalised to the same id (same sourceId + guid); pipeline keeps one story and one cluster.
    expect(pipeline.stories.length).toBe(1);
    expect(pipeline.clusters.length).toBe(1);
    expect(pipeline.clusters[0].articleIds.length).toBe(1);
  });

  it("collapses syndicated copies across publishers via title+date key and keeps one canonical cluster", () => {
    const wireTitle = "Council approves new transport plan for the city region";
    const bbc = normalizeArticle(
      { item: item({ title: wireTitle, guid: "wire-guid-999", url: "https://www.bbc.co.uk/news/transport-wire" }), feed: bbcFeed, publisher: bbcPub },
      { now: NOW },
    )!;
    const guardian = normalizeArticle(
      {
        item: item({
          title: wireTitle,
          guid: "guardian-guid-abc",
          url: "https://www.theguardian.com/uk-news/2026/dec/28/transport-plan",
          excerpt: "A different summary sentence about the approved transport plan.",
        }),
        feed: guardianFeed,
        publisher: guardianPub,
      },
      { now: NOW },
    )!;
    expect(bbc.id).not.toBe(guardian.id);
    expect(bbc.dedupeKeys!.titleDate).toBe(guardian.dedupeKeys!.titleDate);
    const dup = dedupeStories([bbc, guardian], { trustTierBySource: { "bbc-news": 1, "the-guardian": 2 } });
    expect(dup.groups.length).toBe(1);
    // One canonical story survives in clustering; duplicate collapses to it.
    const canonicalId = dup.groups[0].canonicalId;
    expect(canonicalId).toBe(bbc.id);
    expect(dup.stories.find((s) => s.id === guardian.id)!.duplicateOf).toBe(bbc.id);
    expect(dup.stories.find((s) => s.id === bbc.id)!.duplicateOf).toBeNull();
    const pipeline = runPipeline(
      [
        { item: item({ title: wireTitle, guid: "wire-guid-999", url: "https://www.bbc.co.uk/news/transport-wire" }), feed: bbcFeed, publisher: bbcPub },
        { item: item({ title: wireTitle, guid: "guardian-guid-abc", url: "https://www.theguardian.com/uk-news/2026/dec/28/transport-plan", excerpt: "A different summary sentence about the approved transport plan." }), feed: guardianFeed, publisher: guardianPub },
      ],
      { now: NOW, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds },
    );
    // Clustering uses canonical only; duplicate is retained with duplicateOf pointer.
    expect(pipeline.clusters.length).toBe(1);
    expect(pipeline.clusters[0].sourceIds).toEqual(["bbc-news"]);
    expect(pipeline.stories.find((s) => s.sourceId === "the-guardian")!.duplicateOf).toBe(pipeline.stories.find((s) => s.sourceId === "bbc-news")!.id);
  });

  it("does not collapse generic short titles published on the same date", () => {
    const a = buildDedupeKeys({ sourceId: "a", canonicalUrl: "https://a.example/1", title: "Update", publishedAt: "2026-12-28T10:00:00Z" });
    const b = buildDedupeKeys({ sourceId: "b", canonicalUrl: "https://b.example/2", title: "Update", publishedAt: "2026-12-28T11:00:00Z" });
    expect(a.titleDate).toBe(b.titleDate); // same title/date key...
    const sa = normalizeArticle({ item: item({ title: "Update", guid: "g1", url: "https://a.example/1" }), feed: bbcFeed, publisher: bbcPub }, { now: NOW })!;
    const sb = normalizeArticle({ item: item({ title: "Update", guid: "g2", url: "https://b.example/2", excerpt: "Unrelated notice." }), feed: guardianFeed, publisher: guardianPub }, { now: NOW })!;
    const dup = dedupeStories([sa, sb]); // ...but <4 tokens is not used for collapsing
    expect(dup.groups.length).toBe(0);
    expect(sa.duplicateOf).toBeNull();
    expect(sb.duplicateOf).toBeNull();
  });
});
