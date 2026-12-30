import { describe, expect, it } from "vitest";
import type { Story, StoryCluster } from "@biaslens/shared";
import { createApp } from "../src/app";
import { MemoryStore } from "../src/store";

const TOPICS = ["politics", "sport", "weird"];
const at = (minute: number) => new Date(Date.parse("2026-12-28T08:00:00Z") + minute * 60_000).toISOString();

function row(n: number, minute = n): { story: Story; cluster: StoryCluster } {
  const [id, clusterId, sourceId, title] = [`st_${String(n).padStart(12, "0")}`, `cl_${String(n).padStart(12, "0")}`, n % 2 ? "bbc-news" : "sky-news", `Mayor opens bridge number ${n + 100}`];
  const story = { id, clusterId, sourceId, feedId: "f", title, excerpt: "Crowds came.", url: `https://example.com/${n}`, canonicalUrl: `https://example.com/${n}`, publishedAt: at(minute), fetchedAt: at(minute), language: n % 5 ? "en" : "fr", topics: [TOPICS[n % 3]], entities: [], contentHash: String(n).padStart(64, "0"), simhash: "0".repeat(16), duplicateOf: null, lifecycle: "active", rights: { licenceStatus: "open_feed", excerptLimit: 280, imageRights: "none", paywall: false } } as unknown as Story;
  const cluster = { id: clusterId, representativeHeadline: title, representativeArticleId: id, articleIds: [id], sourceIds: [sourceId], topics: [TOPICS[n % 3]], firstSeenAt: at(minute), lastSeenAt: at(minute), lifecycle: "developing", confidence: 0.8, summary: "Crowds came.", bias: { median: 0, spread: n % 7, min: 0, max: 0, byLane: {} }, scores: { virality: 1, memeability: 1, freshness: 50, risk: 5, diversity: 0 } } as unknown as StoryCluster;
  return { story, cluster };
}

async function setup(count = 30) {
  const rows = Array.from({ length: count }, (_, n) => row(n));
  const store = new MemoryStore({ stories: rows.map((r) => r.story), clusters: rows.map((r) => r.cluster), apiKeys: [] });
  const app = createApp({ store, env: { RATE_LIMIT_DISABLED: "1" }, now: () => new Date("2026-12-28T12:00:00Z"), apiKeys: [] });
  const get = async (query: Record<string, string>) => {
    const res = await app.request(`/api/v1/stories?${new URLSearchParams(query)}`);
    return { status: res.status, body: (await res.json()) as any };
  };
  const add = (n: number, minute: number) => {
    const r = row(n, minute);
    (store as any).stories.set(r.story.id, r.story);
    (store as any).clusters.set(r.cluster.id, r.cluster);
  };
  return { get, add };
}

describe("search API (PRJ-6092)", () => {
  it.each(["recency", "relevance", "spread"])("pages by %s without repeats or gaps while stories arrive", async (sort) => {
    const { get, add } = await setup();
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 20; page++) {
      const { body }: { body: any } = await get({ q: "mayor", sort, limit: "7", ...(cursor ? { cursor } : {}) });
      seen.push(...body.items.map((i: any) => i.cluster.id));
      cursor = body.nextCursor;
      if (!cursor) break;
      add(200 + page, 200 + page); // Newer than every story, so it lands on the first page.
    }
    const original = Array.from({ length: 30 }, (_, n) => row(n).cluster.id);
    expect(new Set(seen).size).toBe(seen.length);
    expect(original.filter((id) => !seen.includes(id))).toEqual([]);
  });

  it("combines filters, and counts matches by topic, outlet and language", async () => {
    const { get } = await setup();
    const all = (await get({ q: "bridge", facets: "true", limit: "1" })).body;
    expect(all.total).toBe(30);
    expect(all.facets.topics).toEqual(TOPICS.map((value) => ({ value, count: 10 })));
    expect(all.facets.sources.map((s: any) => [s.value, s.count])).toEqual([["bbc-news", 15], ["sky-news", 15]]);
    expect(all.facets.languages).toEqual([{ value: "en", count: 24 }, { value: "fr", count: 6 }]);

    const some = (await get({ q: "bridge", topic: "sport", sourceId: "bbc-news", language: "EN", since: at(5), facets: "true" })).body;
    const want = Array.from({ length: 30 }, (_, n) => n).filter((n) => n % 3 === 1 && n % 2 === 1 && n % 5 && n >= 5);
    expect(some.items.map((i: any) => i.cluster.id).sort()).toEqual(want.map((n) => row(n).cluster.id));
    expect(some.facets.topics).toEqual([{ value: "sport", count: want.length }]);
    expect((await get({ q: "bridge" })).body.facets).toBeUndefined();
  });

  it("corrects a typing mistake and says so", async () => {
    const { get } = await setup();
    expect((await get({ q: "bridgr" })).body).toMatchObject({ total: 30, correctedQuery: "bridge" });
    expect((await get({ q: "bridge" })).body.correctedQuery).toBeUndefined();
    // A real word hidden by a filter is not a mistake.
    const hidden = (await get({ q: "bridge", topic: "gaming" })).body;
    expect(hidden.total).toBe(0);
    expect(hidden.correctedQuery).toBeUndefined();
  });

  it("still takes row-number cursors and refuses broken ones", async () => {
    const { get } = await setup();
    expect((await get({ q: "mayor", limit: "10", cursor: btoa("o:25") })).body.items).toHaveLength(5);
    for (const cursor of ["nonsense", btoa("{}"), btoa('{"o":-1,"id":"x","t":"","s":0,"b":0}')]) expect((await get({ q: "mayor", cursor })).status).toBe(400);
    expect((await get({ language: "english" })).status).toBe(400);
  });
});
