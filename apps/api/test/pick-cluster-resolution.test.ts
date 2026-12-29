import { describe, expect, it } from "vitest";
import { MemeBriefSchema, SOURCE_REGISTRY_SEED, type Story, type StoryCluster } from "@biaslens/shared";
import { normalizeArticle, scoreStory } from "@biaslens/core";
import { createApp } from "../src/app";
import { MemoryStore } from "../src/store";
import { makeApiKeyRecord } from "../src/auth";

const NOW = new Date("2026-12-29T12:00:00Z");
const feed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;
const publisher = SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === feed.sourceId)!;

function mk(slug: string, title: string, clusterId: string): { story: Story; cluster: StoryCluster } {
  const url = `https://www.bbc.co.uk/news/${slug}`;
  const story = normalizeArticle({ item: { title, url, publishedAt: "2026-12-29T09:00:00Z", guid: slug }, feed, publisher }, { now: NOW })!;
  story.clusterId = clusterId;
  story.scores = scoreStory({ title, sourceId: story.sourceId, publishedAt: story.publishedAt, fetchedAt: story.fetchedAt, topics: story.topics, clusterSpread: 0, distinctSources: 1 }, NOW);
  const s = story.scores;
  const cluster: StoryCluster = {
    id: clusterId, representativeHeadline: title, representativeArticleId: story.id, articleIds: [story.id], sourceIds: [story.sourceId],
    firstSeenAt: "2026-12-29T09:00:00.000Z", lastSeenAt: "2026-12-29T09:00:00.000Z", topics: story.topics,
    bias: { min: 0, max: 0, median: 0, spread: 0, bySource: { [story.sourceId]: 0 } },
    scores: { virality: s.virality.score, memeability: s.memeability.score, freshness: s.freshness.score, risk: s.risk.score, diversity: 0 },
    lifecycle: "developing", confidence: 0.5, summary: title,
  };
  return { story, cluster };
}

async function harness(stories: Story[], clusters: StoryCluster[]) {
  const store = new MemoryStore({ stories, clusters, apiKeys: [] });
  const key = await makeApiKeyRecord({ agent: "pick-test", scopes: ["stories:read", "stories:claim"], key: "bl_live_pick_cluster_test_01" });
  await store.saveApiKey(key.record);
  const app = createApp({ store, env: { RATE_LIMIT_DISABLED: "1" }, now: () => NOW, apiKeys: [key.record] });
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, { method, headers: { Authorization: `Bearer ${key.plaintext}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: (await res.json()) as any };
  };
  return { store, call };
}

describe("pick_for_meme cluster resolution", () => {
  for (const preset of ["shitpost", "safe-viral", "meme-hunt"]) {
    it(`${preset}: picks a story whose own cluster row is missing, and the id stays usable afterwards`, async () => {
      const { story, cluster } = mk("goose", "Goose brings rush-hour commute to a standstill", "cl_ranked000001");
      story.clusterId = "cl_neverwritten1";
      const { call } = await harness([story], [cluster]);
      const pick = await call("POST", "/api/v1/pick", { preset });
      expect(pick.status).toBe(200);
      expect(pick.json.story.id).toBe(story.id);
      expect(pick.json.cluster.id).toBe(cluster.id);
      expect((await call("GET", `/api/v1/stories/${story.id}`)).status).toBe(200);
      expect((await call("GET", `/api/v1/stories/${story.id}/brief`)).status).toBe(200);
    });
  }

  it("skips a candidate that cannot be resolved instead of failing the pick", async () => {
    const broken = mk("ufo", "UFO robot llama found in haunted duck pond", "cl_broken0000001");
    const good = mk("council", "Council approves new budget", "cl_good000000001");
    const { store, call } = await harness([broken.story, good.story], [broken.cluster, good.cluster]);
    const original = store.getStory.bind(store);
    store.getStory = async (id: string) => (id === broken.story.id ? undefined : original(id));
    const pick = await call("POST", "/api/v1/pick", { preset: "shitpost" });
    expect(pick.status).toBe(200);
    expect(pick.json.story.id).toBe(good.story.id);
  });

  it("returns the cluster it ranked when a moved story is still listed by its old cluster", async () => {
    const { story, cluster } = mk("donkey", "Donkey refuses to leave village pub", "cl_home000000001");
    const stale = { ...cluster, id: "cl_stale00000001" };
    const { call } = await harness([story], [stale, cluster]);
    const rank = await call("POST", "/api/v1/rank", { preset: "meme-hunt" });
    expect(rank.json.items.map((i: any) => i.clusterId)).toEqual([cluster.id]);
    const pick = await call("POST", "/api/v1/pick", { preset: "meme-hunt", mode: "full" });
    expect(pick.json.cluster.id).toBe(cluster.id);
    expect(pick.json.cluster.scores.memeability).toBe(rank.json.items[0].scores.memeability);
    expect(pick.json.brief.scores.risk).toBe(rank.json.items[0].scores.risk);
  });

  it("puts cleared-image guidance in the brief and no publisher image", async () => {
    const { story, cluster } = mk("donkey", "Donkey refuses to leave village pub", "cl_home000000001");
    const { call } = await harness([story], [cluster]);
    const { json } = await call("POST", "/api/v1/pick", { preset: "meme-hunt", mode: "full" });
    expect(MemeBriefSchema.safeParse(json.brief).error?.issues ?? []).toEqual([]);
    expect(json.brief.images.usable).toEqual([]);
    expect(json.brief.images.searches[0]).toMatchObject({ provider: "openverse", query: "donkey" });
  });

  it("never picks war news for a meme, even in a preset that keeps it for readers", async () => {
    const war = mk("war", "Missile strike on Kyiv kills four", "cl_war0000000001");
    const { call } = await harness([war.story], [war.cluster]);
    const rank = await call("POST", "/api/v1/rank", { preset: "balanced" });
    expect(rank.json.items).toHaveLength(1);
    const pick = await call("POST", "/api/v1/pick", { preset: "balanced" });
    expect(pick.status).toBe(422);
  });
});
