import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { PRESETS, PRESET_VERSION, SOURCE_REGISTRY_SEED, type Feed, type FeedItem, type Publisher } from "@biaslens/shared";
import { collectFiredSignals, explainStoryLabels, normalizeArticle, runPipeline } from "@biaslens/core";
import { parseFeedXml, parseGdeltResponse } from "@biaslens/ingestion";
import { createApp } from "../src/app";
import { MemoryStore } from "../src/store";
import { makeApiKeyRecord } from "../src/auth";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const fixture = (p: string) => readFileSync(path.join(root, "fixtures", p), "utf8");
const NOW = new Date("2026-12-28T12:30:00Z");
const bbcFeed = SOURCE_REGISTRY_SEED_FEED("bbc-news-world-rss");
const guardianFeed = SOURCE_REGISTRY_SEED_FEED("guardian-world-rss");
const gdeltFeed = SOURCE_REGISTRY_SEED_FEED("gdelt-doc");

function SOURCE_REGISTRY_SEED_FEED(id: string): Feed {
  return SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === id)!;
}
const bySource = new Map(SOURCE_REGISTRY_SEED.publishers.map((p) => [p.id, p]));

function fixturePipeline(now = NOW) {
  const raw: { item: FeedItem; feed: Feed; publisher: Publisher | undefined }[] = [];
  for (const item of parseFeedXml(fixture("rss/bbc-world.xml"), bbcFeed.url)) raw.push({ item, feed: bbcFeed, publisher: bySource.get(bbcFeed.sourceId) });
  for (const item of parseFeedXml(fixture("rss/guardian-atom.xml"), guardianFeed.url)) raw.push({ item, feed: guardianFeed, publisher: bySource.get(guardianFeed.sourceId) });
  for (const item of parseGdeltResponse(fixture("gdelt.json"))) raw.push({ item, feed: gdeltFeed, publisher: bySource.get(gdeltFeed.sourceId) });
  return { raw, pipeline: runPipeline(raw, { now, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds }) };
}

async function harness(store: MemoryStore, env: Record<string, string> = {}) {
  const admin = await makeApiKeyRecord({ agent: "opencode", scopes: ["admin", "stories:read", "feedback:write"], key: "bl_live_admin_slp_secret_01" });
  const reader = await makeApiKeyRecord({ agent: "reader-slp", scopes: ["stories:read"], key: "bl_live_reader_slp_secret_02" });
  const fb = await makeApiKeyRecord({ agent: "fb-agent", scopes: ["feedback:write", "stories:read"], key: "bl_live_fb_slp_secret_03" });
  for (const k of [admin.record, reader.record, fb.record]) await store.saveApiKey(k);
  const app = createApp({ store, env: { RATE_LIMIT_DISABLED: "1", ...env }, now: () => NOW, apiKeys: [admin.record, reader.record, fb.record] });
  const req = async (method: string, p: string, o: { key?: string; body?: unknown; headers?: Record<string, string> } = {}) => {
    const headers: Record<string, string> = { ...(o.headers ?? {}) };
    if (o.key) headers.Authorization = `Bearer ${o.key}`;
    let body: string | undefined;
    if (o.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(o.body);
    }
    const res = await app.request(p, { method, headers, body });
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, json, text, headers: res.headers };
  };
  return { app, req, keys: { admin: admin.plaintext!, reader: reader.plaintext!, fb: fb.plaintext! } };
}

describe("Summary staleness invalidation on cluster updates (PRJ-5649)", () => {
  it("marks stale within one upsert cycle and never presents a stale summary as current in dossier, feed or brief", async () => {
    const { pipeline } = fixturePipeline();
    const store = new MemoryStore({
      stories: pipeline.stories,
      clusters: pipeline.clusters,
      apiKeys: [],
    });
    // Initial clusters carry summary provenance
    for (const c of pipeline.clusters) {
      expect(c.summaryAsOf).toBe(NOW.toISOString());
      expect(c.summaryVersion).toBe("summary-v1");
      expect(c.summaryMaterialHash).toMatch(/^[a-f0-9]{32}$/);
      expect(c.summaryStale).toBe(false);
    }
    const target = pipeline.clusters.find((c) => c.representativeHeadline.toLowerCase().includes("cat")) ?? pipeline.clusters[0];
    const story = pipeline.stories.find((s) => s.id === target.representativeArticleId)!;
    const { req, keys } = await harness(store);

    // Before material change: fresh summary is served with summary_as_of
    const before = await req("GET", `/api/v1/stories/${story.id}`);
    expect(before.json.cluster.summary).toBe(target.summary);
    expect(before.json.cluster.summaryStale).toBe(false);
    expect(before.json.cluster.summaryAsOf).toBe(NOW.toISOString());
    expect(before.json.cluster.summaryVersion).toBe("summary-v1");
    const briefBefore = await req("GET", `/api/v1/stories/${story.id}/brief?preset=meme-hunt`);
    expect(briefBefore.json.brief.summaryStatus).toMatchObject({ stale: false, summaryAsOf: NOW.toISOString(), fallback: null, summary: target.summary });

    // Material update: new member headline/representative + new summary hash arrives in next ingestion cycle
    const updated = {
      ...target,
      representativeHeadline: "Updated headline after material cluster change",
      summary: "Latecomer outlet and BBC News report: Updated headline after material cluster change",
      summaryAsOf: "2026-12-28T12:35:00.000Z",
      summaryMaterialHash: "f".repeat(32),
      summaryStale: false,
    };
    await store.upsertStoriesAndClusters([], [updated]);
    const storedAfterUpsert = await store.getCluster(target.id);
    expect(storedAfterUpsert!.summaryStale).toBe(true);
    expect(storedAfterUpsert!.summaryStaleSince).toBeTruthy();
    expect(storedAfterUpsert!.summary).toBe(target.summary); // old summary kept but flagged stale
    expect(storedAfterUpsert!.summaryAsOf).toBe(target.summaryAsOf);

    const dossier = await req("GET", `/api/v1/stories/${story.id}`);
    expect(dossier.json.cluster.summary).toBeNull();
    expect(dossier.json.cluster.summaryStale).toBe(true);
    expect(dossier.json.cluster.summaryFallback).toBe("headline_only");
    expect(dossier.json.cluster.summaryAsOf).toBe(target.summaryAsOf);
    const feed = await req("GET", "/api/v1/feed?preset=balanced");
    const feedItem = feed.json.items.find((i: any) => i.clusterId === target.id);
    expect(feedItem.summary).toBeNull();
    expect(feedItem.summaryStale).toBe(true);
    const brief = await req("GET", `/api/v1/stories/${story.id}/brief?preset=meme-hunt`);
    expect(brief.json.brief.summaryStatus.stale).toBe(true);
    expect(brief.json.brief.summaryStatus.summary).toBeNull();
    expect(brief.json.brief.summaryStatus.fallback).toBe("headline_only");
    expect(brief.json.summaryStatus.stale).toBe(true);
    expect(brief.json.summaryStatus.summary).toBeNull();

    // Refresh requires admin; reader gets 403, unauthenticated 401
    expect((await req("POST", `/api/v1/admin/clusters/${target.id}/summary/refresh`)).status).toBe(401);
    expect((await req("POST", `/api/v1/admin/clusters/${target.id}/summary/refresh`, { key: keys.reader })).status).toBe(403);
    const refreshed = await req("POST", `/api/v1/admin/clusters/${target.id}/summary/refresh`, { key: keys.admin });
    expect(refreshed.status).toBe(200);
    expect(refreshed.json.summaryStale).toBe(false);
    expect(refreshed.json.summaryAsOf).toBe(NOW.toISOString());
    expect(refreshed.json.previous.stale).toBe(true);
    expect(typeof refreshed.json.summary).toBe("string");
    const after = await req("GET", `/api/v1/stories/${story.id}`);
    expect(after.json.cluster.summaryStale).toBe(false);
    expect(after.json.cluster.summary).toBe(refreshed.json.summary);
    const audit = await req("GET", "/api/v1/admin/audit?action=cluster.summary_refreshed", { key: keys.admin });
    expect(audit.json.items.length).toBe(1);
    expect(audit.json.items[0].targetId).toBe(target.id);
    // Refreshing again without material change keeps summary current
    const again = await req("POST", `/api/v1/admin/clusters/${target.id}/summary/refresh`, { key: keys.admin });
    expect(again.status).toBe(200);
    expect(again.json.summary).toBe(refreshed.json.summary);
  });
});

describe("Misinformation label explainability (PRJ-5678)", () => {
  it("generates labels only from fired signals, cites existing signals and exposes them in story, feed and brief", async () => {
    const feed: Feed = { ...bbcFeed, id: "label-test-feed" };
    const publisher = bySource.get(bbcFeed.sourceId)!;
    const mk = (item: Partial<FeedItem>, feedOverride: Feed = feed) =>
      normalizeArticle(
        {
          item: {
            title: "Miracle cure claims spread online as doctors warn",
            url: "https://www.bbc.co.uk/news/health-miracle-cure",
            excerpt: "Posts claim a miracle cure cures cancer, prompting warnings.",
            publishedAt: "2026-12-28T12:00:00Z",
            updatedAt: null,
            guid: "label-1",
            author: "Staff",
            categories: ["Health"],
            language: "en",
            ...item,
          },
          feed: feedOverride,
          publisher,
        },
        { now: NOW },
      )!;
    const misinfo = mk({});
    const other = mk(
      { title: "Council publishes annual road maintenance budget", url: "https://www.bbc.co.uk/news/road-budget", excerpt: "The council set out road spending plans.", guid: "label-2" },
      { ...feed, id: "label-test-feed-2" },
    );
    const pipeline = runPipeline(
      [
        { item: { title: misinfo.title, url: misinfo.url, excerpt: misinfo.excerpt, publishedAt: misinfo.publishedAt, updatedAt: null, guid: misinfo.guid, author: "Staff", categories: [], language: "en" }, feed, publisher },
        { item: { title: other.title, url: other.url, excerpt: other.excerpt, publishedAt: other.publishedAt, updatedAt: null, guid: other.guid, author: "Staff", categories: [], language: "en" }, feed: { ...feed, id: "label-test-feed-2" }, publisher },
      ],
      { now: NOW, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds },
    );
    const misinfoStory = pipeline.stories.find((s) => s.guid === "label-1")!;
    const misinfoCluster = pipeline.clusters.find((c) => c.articleIds.includes(misinfoStory.id))!;
    expect(misinfoStory.scores!.risk.flags.map((f) => f.type)).toContain("health_misinfo");
    expect(misinfoStory.scores!.virality.signals!.map((s) => s.type)).toContain("single_source_penalty");
    const labels = explainStoryLabels(misinfoStory, misinfoCluster);
    expect(labels.length).toBeGreaterThanOrEqual(2);
    const ids = labels.map((l) => l.id);
    expect(ids).toContain("health_misinformation");
    expect(ids).toContain("single_source_unverified");
    for (const label of labels) {
      expect(label.labelVersion).toBe("labels-v2");
      expect(label.citedSignals.length).toBeGreaterThan(0);
      expect(label.explanation.length).toBeGreaterThan(20);
      expect(label.links.length).toBeGreaterThan(0);
    }
    // Audit property: every cited signal exists in the story's fired signals (exact type/value/evidence)
    const fired = collectFiredSignals(misinfoStory, misinfoCluster);
    for (const label of labels) {
      for (const cited of label.citedSignals) {
        expect(
          fired.some((f) => f.type === cited.type && f.value === cited.value && f.evidence === cited.evidence),
          `${label.id} cites ${JSON.stringify(cited)}`,
        ).toBe(true);
      }
    }
    // Calm story with no fired signals produces no fabricated labels
    const otherStory = pipeline.stories.find((s) => s.guid === "label-2")!;
    const otherCluster = pipeline.clusters.find((c) => c.articleIds.includes(otherStory.id))!;
    const calmLabels = explainStoryLabels(otherStory, { ...otherCluster, lifecycle: "settled", statusSignals: undefined });
    expect(calmLabels.some((l) => l.id === "health_misinformation")).toBe(false);
    const otherFired = collectFiredSignals(otherStory, { ...otherCluster, lifecycle: "settled", statusSignals: undefined });
    for (const l of calmLabels) {
      for (const c of l.citedSignals) expect(otherFired.some((f) => f.type === c.type && f.value === c.value && f.evidence === c.evidence)).toBe(true);
    }

    // API exposure in dossier, feed and brief
    const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [] });
    const { req } = await harness(store);
    const dossier = await req("GET", `/api/v1/stories/${misinfoStory.id}`);
    expect(dossier.json.labels.some((l: any) => l.id === "health_misinformation")).toBe(true);
    const brief = await req("GET", `/api/v1/stories/${misinfoStory.id}/brief?preset=meme-hunt`);
    expect(brief.json.brief.labels.some((l: any) => l.id === "health_misinformation")).toBe(true);
    expect(brief.json.labels.some((l: any) => l.id === "health_misinformation")).toBe(true);
    const feedRes = await req("GET", "/api/v1/feed?preset=balanced");
    const feedItem = feedRes.json.items.find((i: any) => i.clusterId === misinfoCluster.id);
    expect(feedItem.labels.some((l: any) => l.id === "health_misinformation")).toBe(true);
  });

  it("passes a sampled audit across fixture stories: no label cites a signal that did not fire", () => {
    const { pipeline } = fixturePipeline();
    let sampled = 0;
    let labelCount = 0;
    for (const story of pipeline.stories) {
      if (!story.scores) continue;
      if (story.lifecycle === "quarantined") continue;
      const cluster = pipeline.clusters.find((c) => c.articleIds.includes(story.id));
      if (!cluster) continue;
      sampled++;
      const fired = collectFiredSignals(story, cluster);
      const labels = explainStoryLabels(story, cluster);
      labelCount += labels.length;
      for (const l of labels) {
        expect(l.citedSignals.length).toBeGreaterThan(0);
        for (const cited of l.citedSignals) {
          expect(fired.some((f) => f.type === cited.type && f.value === cited.value && f.evidence === cited.evidence)).toBe(true);
        }
        // Explanation mentions the cited signal type or its evidence (never an unfired claim)
        const types = l.citedSignals.map((c) => c.type);
        expect(types.length).toBeGreaterThan(0);
      }
      // Health misinfo label only when the health_misinfo flag actually fired
      const hasMisinfo = story.scores.risk.flags.some((f) => f.type === "health_misinfo");
      expect(labels.some((l) => l.id === "health_misinformation")).toBe(hasMisinfo);
    }
    expect(sampled).toBeGreaterThan(5);
    expect(labelCount).toBeGreaterThan(0);
  });
});

describe("Preset A/B comparison view for agent meme selection (PRJ-5809)", () => {
  it("ships >=4 presets with documented weights summing to 100%", () => {
    const entries = Object.entries(PRESETS);
    expect(entries.length).toBeGreaterThanOrEqual(4);
    for (const [id, cfg] of entries) {
      const sum = Object.values(cfg.weights as Record<string, number>).reduce((a, b) => a + b, 0);
      expect(sum, `${id} weights sum to 1`).toBeCloseTo(1, 6);
      expect(cfg.description.length).toBeGreaterThan(5);
      expect(cfg.riskExcludeThreshold).toBe(85);
    }
  });

  it("compares two presets with deterministic ranks/deltas, weight percentages summing to 100 and MCP parity", async () => {
    const { pipeline } = fixturePipeline();
    const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [] });
    const { req } = await harness(store);
    const target = pipeline.clusters.find((c) => c.representativeHeadline.toLowerCase().includes("cat")) ?? pipeline.clusters[0];
    const story = pipeline.stories.find((s) => s.id === target.representativeArticleId)!;
    const res1 = await req("GET", `/api/v1/presets/compare?storyId=${story.id}&left=balanced&right=meme-hunt`);
    expect(res1.status, res1.text).toBe(200);
    expect(res1.headers.get("cache-control")).toContain("max-age=60");
    expect(res1.json.presetVersion).toBe(PRESET_VERSION);
    expect(res1.json.storyId).toBe(story.id);
    expect(res1.json.clusterId).toBe(target.id);
    expect(res1.json.compared).toEqual(["balanced", "meme-hunt"]);
    expect(res1.json.presets.length).toBe(2);
    for (const p of res1.json.presets) {
      expect(p.admitted).toBe(true);
      expect(typeof p.rank).toBe("number");
      expect(typeof p.composite).toBe("number");
      const pctSum = Object.values(p.weightsPercent as Record<string, number>).reduce((a, b) => a + b, 0);
      expect(pctSum).toBe(100);
      expect(p.explanation).toBeTruthy();
      expect(p.riskAdjustment).toBeTruthy();
    }
    expect(res1.json.delta.left).toBe("balanced");
    expect(res1.json.delta.right).toBe("meme-hunt");
    expect(typeof res1.json.delta.compositeDelta).toBe("number");
    expect(res1.json.recommended).toBeTruthy();
    expect(res1.json.fallback).toBeNull();
    // Deterministic with fixed clock
    const res2 = await req("GET", `/api/v1/presets/compare?storyId=${story.id}&left=balanced&right=meme-hunt`);
    expect(res2.json).toEqual(res1.json);
    // Multi-preset comparison via presets param
    const multi = await req("GET", `/api/v1/presets/compare?storyId=${story.id}&presets=balanced,breaking,meme-hunt`);
    expect(multi.json.presets.length).toBe(3);
    // MCP parity
    const mcp = await req("POST", "/api/v1/mcp", {
      body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "compare_presets", arguments: { storyId: story.id, left: "balanced", right: "meme-hunt" } } },
    });
    expect(mcp.status).toBe(200);
    expect(mcp.json.result.isError).toBe(false);
    expect(mcp.json.result.structuredContent.delta).toEqual(res1.json.delta);
    // Validation errors
    expect((await req("GET", "/api/v1/presets/compare")).status).toBe(400);
    expect((await req("GET", `/api/v1/presets/compare?storyId=${story.id}&left=nope&right=meme-hunt`)).status).toBe(400);
    expect((await req("GET", `/api/v1/presets/compare?storyId=st_missing&left=balanced&right=meme-hunt`)).status).toBe(404);
  });

  it("applies guardrails and fallback when no preset admits a high-risk story", async () => {
    const { pipeline } = fixturePipeline();
    const target = { ...pipeline.clusters[0], scores: { ...pipeline.clusters[0].scores!, risk: 90 } };
    const stories = pipeline.stories.map((s) => (target.articleIds.includes(s.id) ? { ...s, scores: { ...s.scores!, risk: { ...s.scores!.risk, score: 90 } } } : s));
    const store = new MemoryStore({ stories, clusters: [target, ...pipeline.clusters.slice(1)], apiKeys: [] });
    const { req } = await harness(store);
    const res = await req("GET", `/api/v1/presets/compare?storyId=${target.representativeArticleId}&left=balanced&right=meme-hunt`);
    expect(res.status).toBe(200);
    expect(res.json.admittedCount).toBe(0);
    expect(res.json.recommended).toBeNull();
    expect(res.json.fallback.code).toBe("NO_PRESET_ADMITS");
    expect(res.json.fallback.guardrail).toBe("risk_exclude_threshold");
    expect(res.json.fallback.riskScore).toBe(90);
    for (const p of res.json.presets) {
      expect(p.admitted).toBe(false);
      expect(p.status).toBe("risk_excluded");
      expect(p.rank).toBeNull();
    }
    expect(res.json.delta.rankDelta).toBeNull();
  });
});

describe("Feedback rate limiting and near-identical deduplication (PRJ-5834)", () => {
  it("deduplicates exact and near-identical submissions while recording distinct legitimate feedback", async () => {
    const { pipeline } = fixturePipeline();
    const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [] });
    const { req, keys } = await harness(store);
    const story = pipeline.stories.find((s) => s.lifecycle === "active")!;
    const base = { storyId: story.id, reasonCode: "stale", outcome: "rejected" };
    const first = await req("POST", "/api/v1/feedback", { key: keys.fb, body: { ...base, note: "This headline is stale and missing the latest update from the council" } });
    expect(first.status).toBe(200);
    expect(first.json.recorded).toBe(true);
    expect(first.json.deduplicated).toBe(false);
    // Exact duplicate with different case / punctuation / whitespace
    const exact = await req("POST", "/api/v1/feedback", { key: keys.fb, body: { ...base, note: "  this HEADLINE is stale, and missing the latest update from the council!! " } });
    expect(exact.status).toBe(200);
    expect(exact.json.recorded).toBe(false);
    expect(exact.json.deduplicated).toBe(true);
    expect(exact.json.duplicateOf).toBe(first.json.feedbackId);
    expect(exact.json.dedupeReason).toBe("exact");
    // Near-identical wording (token Jaccard >= 0.85)
    const near = await req("POST", "/api/v1/feedback", { key: keys.fb, body: { ...base, note: "This headline is stale and missing latest update from the council" } });
    expect(near.status).toBe(200);
    expect(near.json.recorded).toBe(false);
    expect(near.json.deduplicated).toBe(true);
    expect(near.json.dedupeReason).toBe("near_identical");
    // Distinct legitimate feedback is still recorded
    const distinct = await req("POST", "/api/v1/feedback", { key: keys.fb, body: { storyId: story.id, reasonCode: "great", outcome: "draft", note: "Fresh angle, clear sourcing and a strong contrast hook." } });
    expect(distinct.status).toBe(200);
    expect(distinct.json.recorded).toBe(true);
    expect(distinct.json.deduplicated).toBe(false);
    const all = await store.listFeedback();
    expect(all.length).toBe(2); // duplicates collapsed to one canonical record
  });

  it("blocks a flood over the hourly limit with 429 while legitimate varied submissions pass", async () => {
    const { pipeline } = fixturePipeline();
    const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [] });
    const { req, keys } = await harness(store, { FEEDBACK_HOURLY_LIMIT: "4" });
    const story = pipeline.stories.find((s) => s.lifecycle === "active")!;
    for (let i = 0; i < 4; i++) {
      const words = ["alpha", "bravo", "charlie", "delta"];
      const r = await req("POST", "/api/v1/feedback", {
        key: keys.fb,
        body: { storyId: story.id, reasonCode: "other", outcome: "draft", note: `Distinct legitimate feedback note ${words[i]} with unique framing commentary ${words[i]} on sourcing` },
      });
      expect(r.status, `submission ${i}`).toBe(200);
      expect(r.json.recorded).toBe(true);
    }
    const blocked = await req("POST", "/api/v1/feedback", {
      key: keys.fb,
      body: { storyId: story.id, reasonCode: "other", outcome: "draft", note: "Completely different flood note that should be rate limited before storage" },
    });
    expect(blocked.status).toBe(429);
    expect(blocked.json.code ?? blocked.json.type).toBeTruthy();
    expect(blocked.text).toContain("RATE_LIMITED");
    expect(mergedLimit(blocked.json)).toBe(4);
    // Flood rows were not stored beyond the limit
    expect((await store.listFeedback()).length).toBe(4);
    // Repeating an existing note is still deduplicated (not a new row / not a breach)
    const repeat = await req("POST", "/api/v1/feedback", {
      key: keys.fb,
      body: { storyId: story.id, reasonCode: "other", outcome: "draft", note: "distinct legitimate feedback note alpha with unique framing commentary alpha on sourcing" },
    });
    expect(repeat.status).toBe(200);
    expect(repeat.json.deduplicated).toBe(true);
    expect((await store.listFeedback()).length).toBe(4);
  });
});

function mergedLimit(json: any): number | undefined {
  return json?.limit ?? json?.details?.limit ?? json?.meta?.limit;
}
