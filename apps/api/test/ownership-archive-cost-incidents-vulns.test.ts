import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  SOURCE_REGISTRY_SEED,
  inferOwnershipGroup,
  ownershipGraphAt,
  OWNERSHIP_GRAPH_VERSION,
  estimateCostUsd,
  priceForModel,
  cheaperFallbackFor,
  resolveCostBudgetPolicy,
  buildCostDashboard,
  runIncidentDrill,
  renderIncidentTemplate,
  INCIDENT_TEMPLATES,
  INCIDENT_TYPES,
  INCIDENT_APPROVAL_CHAINS,
  pendingApprovalRoles,
  type Feed,
  type FeedItem,
  type Publisher,
  type Story,
  type StoryCluster,
  type IncidentRecord,
  type IncidentUpdateRecord,
} from "@biaslens/shared";
import {
  normalizeArticle,
  runPipeline,
  buildSyndicationGraph,
  buildIndependentCorroboration,
  type SyndicationGroup,
} from "@biaslens/core";
import { parseFeedXml, SafeFetcher } from "@biaslens/ingestion";
import { createApp } from "../src/app";
import { MemoryStore } from "../src/store";
import { makeApiKeyRecord } from "../src/auth";
import {
  archiveRawPayload,
  restoreRawArchive,
  MemoryRawArchiveBucket,
  sha256BytesHex,
  type RawArchiveBucket,
} from "../src/archive";
import { runIngestion } from "../src/ingest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const fixtureJson = (p: string) => JSON.parse(readFileSync(path.join(root, "fixtures", p), "utf8"));
const fixture = (p: string) => readFileSync(path.join(root, "fixtures", p), "utf8");
const NOW = new Date("2026-12-28T12:30:00Z");
const bbcFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;
const guardianFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "guardian-world-rss")!;
const bbcPub = SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === "bbc-news")!;
const guardianPub = SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === "the-guardian")!;

function rawFixtures(): { item: FeedItem; feed: Feed; publisher: Publisher }[] {
  const raw: { item: FeedItem; feed: Feed; publisher: Publisher }[] = [];
  for (const it of parseFeedXml(fixture("rss/bbc-world.xml"), bbcFeed.url)) raw.push({ item: it, feed: bbcFeed, publisher: bbcPub });
  for (const it of parseFeedXml(fixture("rss/guardian-atom.xml"), guardianFeed.url)) raw.push({ item: it, feed: guardianFeed, publisher: guardianPub });
  return raw;
}
function fixturePipeline() {
  return runPipeline(rawFixtures(), { now: NOW, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds });
}

async function harness(store: MemoryStore, opts: { env?: Record<string, string>; archiveBucket?: RawArchiveBucket; now?: () => Date } = {}) {
  const admin = await makeApiKeyRecord({ agent: "opencode", scopes: ["admin", "stories:read"], key: "bl_live_admin_ownership_archive_secret_01" });
  const agent = await makeApiKeyRecord({ agent: "meme-agent", scopes: ["stories:read", "stories:claim", "feedback:write", "handoff:write"], key: "bl_live_agent_ownership_archive_secret_02" });
  const reader = await makeApiKeyRecord({ agent: "reader-only", scopes: ["stories:read"], key: "bl_live_reader_ownership_archive_secret_03" });
  await store.saveApiKey(admin.record);
  await store.saveApiKey(agent.record);
  await store.saveApiKey(reader.record);
  const app = createApp({
    store,
    env: { RATE_LIMIT_DISABLED: "1", ...(opts.env ?? {}) },
    now: opts.now ?? (() => NOW),
    apiKeys: [admin.record, agent.record, reader.record],
    archiveBucket: opts.archiveBucket,
  });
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
  return { req, app, keys: { admin: admin.plaintext!, agent: agent.plaintext!, reader: reader.plaintext! } };
}

function customFeed(sourceId: string): Feed {
  return { ...bbcFeed, id: `${sourceId}-rss`, sourceId, url: `https://feeds.example.test/${sourceId}.xml`, attributionText: sourceId };
}
function customPublisher(id: string, name: string, ownership: string): Publisher {
  return { ...bbcPub, id, name, ownership };
}
function rawItem(feed: Feed, publisher: Publisher, title: string, guid: string, excerpt = ""): { item: FeedItem; feed: Feed; publisher: Publisher } {
  return {
    item: {
      title,
      url: `https://news.example.test/${feed.sourceId}/${guid}`,
      excerpt,
      publishedAt: "2026-12-28T10:00:00Z",
      guid,
      author: "Staff",
      categories: [],
      language: "en",
    },
    feed,
    publisher,
  };
}

describe("Source ownership and syndication graph with dated edges and provenance (PRJ-5707)", () => {
  it("groups sister titles correctly and respects historical ownership effective dates on the fixture", () => {
    const data = fixtureJson("evals/ownership-eval.json") as {
      cases: { id: string; sourceId: string; sourceName: string; at: string; expectedGroupId: string; expectedGroupName: string }[];
    };
    expect(data.cases.length).toBeGreaterThanOrEqual(12);
    for (const c of data.cases) {
      const res = inferOwnershipGroup({ sourceId: c.sourceId, sourceName: c.sourceName, at: c.at });
      expect(res.version).toBe(OWNERSHIP_GRAPH_VERSION);
      expect(res.groupId, c.id).toBe(c.expectedGroupId);
      expect(res.groupName, c.id).toBe(c.expectedGroupName);
      expect(res.effectiveFrom, c.id).toBeTruthy();
      expect(res.source, c.id).toBeTruthy();
      expect(res.asOf, c.id).toBe(new Date(c.at).toISOString());
    }
    // Historical change: Daily Express moves from Northern & Shell to Reach on 2018-02-26.
    const before = inferOwnershipGroup({ sourceId: "daily-express", at: "2018-02-25T23:59:59Z" });
    const after = inferOwnershipGroup({ sourceId: "daily-express", at: "2018-02-26T00:00:00Z" });
    expect(before.groupId).toBe("northern-shell");
    expect(before.effectiveTo).toBe("2018-02-26");
    expect(before.matched).toBe("history:daily-express");
    expect(after.groupId).toBe("reach");
    expect(after.effectiveTo).toBeNull();
    // Publisher ownership field works for unmapped source ids.
    const byOwnerField = inferOwnershipGroup({ sourceId: "some-new-title", sourceName: "Some New Title", publisherOwnership: "Reach plc" });
    expect(byOwnerField.groupId).toBe("reach");
    // Full graph at a date lists active titles per owner plus provenance for every edge.
    const graph2017 = ownershipGraphAt("2017-06-01T00:00:00Z");
    expect(graph2017.version).toBe(OWNERSHIP_GRAPH_VERSION);
    expect(graph2017.provenance.historyEdges).toBeGreaterThanOrEqual(6);
    const northernShell = graph2017.owners.find((o) => o.ownerId === "northern-shell")!;
    const reach2017 = graph2017.owners.find((o) => o.ownerId === "reach")!;
    expect(northernShell.activeSourceIds).toContain("daily-express");
    expect(reach2017.activeSourceIds).not.toContain("daily-express");
    const reach2020 = ownershipGraphAt("2020-06-01T00:00:00Z").owners.find((o) => o.ownerId === "reach")!;
    expect(reach2020.activeSourceIds).toEqual(expect.arrayContaining(["daily-express", "daily-mirror"]));
    expect(reach2020.sources.find((s) => s.sourceId === "daily-express")!.source).toContain("Reach plc acquisition");
    const doc = readFileSync(path.join(root, "docs/architecture/OWNERSHIP_AND_SYNDICATION.md"), "utf8");
    expect(doc).toContain("ownership-graph-v1");
    expect(doc).toContain("OWNERSHIP_HISTORY");
    expect(doc).toContain("effectiveFrom");
    expect(doc).toContain("syndication-graph-v1");
  });

  it("collapses sister titles at story time, keeps historical independence, and exposes owner + syndication graph", async () => {
    const mkStory = (id: string, sourceId: string, title: string, publishedAt: string): Story =>
      ({ id, sourceId, title, excerpt: "", publishedAt, fetchedAt: publishedAt, sourceName: sourceId } as unknown as Story);
    const express2017 = mkStory("st_a1", "daily-express", "Express: Council backs new transport plan for city region", "2017-06-01T09:00:00Z");
    const mirror2017 = mkStory("st_b1", "daily-mirror", "Mirror: Town hall approves spending blueprint", "2017-06-01T09:30:00Z");
    const express2020 = mkStory("st_a2", "daily-express", "Express: Council backs new transport plan for city region", "2020-06-01T09:00:00Z");
    const mirror2020 = mkStory("st_b2", "daily-mirror", "Mirror: Town hall approves spending blueprint", "2020-06-01T09:30:00Z");
    // 2017: Express (Northern & Shell) and Mirror (Reach) are independent owners -> 2 origins.
    const corr2017 = buildIndependentCorroboration([express2017, mirror2017], [], { sourceNameBySource: { "daily-express": "Daily Express", "daily-mirror": "Daily Mirror" } });
    expect(corr2017.independentOriginCount).toBe(2);
    expect(corr2017.origins.map((o) => o.ownerGroup).sort()).toEqual(["Northern & Shell", "Reach plc"]);
    // 2020: both titles under Reach -> one independent origin with ownership provenance.
    const corr2020 = buildIndependentCorroboration([express2020, mirror2020], [], { sourceNameBySource: { "daily-express": "Daily Express", "daily-mirror": "Daily Mirror" } });
    expect(corr2020.independentOriginCount).toBe(1);
    expect(corr2020.origins[0].kind).toBe("owner_group");
    expect(corr2020.origins[0].ownerGroup).toBe("Reach plc");
    expect(corr2020.origins[0].ownershipSource).toContain("Reach plc acquisition");
    expect(corr2020.origins[0].effectiveFrom).toBe("2018-02-26");
    // Sister titles under News UK collapse; cross-owner do not.
    const sun = mkStory("st_c1", "the-sun", "Sun: Ministers face fury over NHS plan", "2026-12-28T09:00:00Z");
    const times = mkStory("st_d1", "the-times", "Times: Ministers face fury over NHS plan", "2026-12-28T09:10:00Z");
    const guard = mkStory("st_e1", "the-guardian", "Guardian: Ministers face fury over NHS plan", "2026-12-28T09:20:00Z");
    expect(buildIndependentCorroboration([sun, times], [], { sourceNameBySource: { "the-sun": "The Sun", "the-times": "The Times" } }).independentOriginCount).toBe(1);
    expect(
      buildIndependentCorroboration([sun, guard], [], { sourceNameBySource: { "the-sun": "The Sun", "the-guardian": "The Guardian" } }).independentOriginCount,
    ).toBe(2);

    // Syndication relationships graph: wire agency -> member outlets.
    const groups: SyndicationGroup[] = [
      { groupId: "sg_1", originAgency: "Reuters", memberStoryIds: ["st_1", "st_2"], memberSourceIds: ["bbc-news", "the-guardian"], attribution: "Wire copy credited to Reuters", confidence: 0.9 },
      { groupId: "sg_2", originAgency: null, memberStoryIds: ["st_3", "st_4"], memberSourceIds: ["metro", "the-independent"], attribution: "Near-identical copy", confidence: 0.65 },
    ];
    const sgraph = buildSyndicationGraph(groups);
    expect(sgraph.version).toBe("syndication-graph-v1");
    expect(sgraph.edges).toHaveLength(2);
    expect(sgraph.agencyOutlets).toEqual({ Reuters: ["bbc-news", "the-guardian"] });
    expect(sgraph.edges[1].agency).toBeNull();
    expect(sgraph.provenance.rule).toContain("member outlets");

    // Pipeline: every story carries ownership; every cluster carries syndicationGraph; API exposes both in bundle/feed/sources.
    const pipeline = fixturePipeline();
    for (const s of pipeline.stories) {
      expect(s.ownership?.version).toBe(OWNERSHIP_GRAPH_VERSION);
      expect(s.ownership?.groupId).toBeTruthy();
      expect(s.ownership?.source).toBeTruthy();
      expect(s.ownership?.effectiveFrom).toBeTruthy();
    }
    for (const c of pipeline.clusters) {
      expect(c.syndicationGraph?.version).toBe("syndication-graph-v1");
      expect(Array.isArray(c.syndicationGraph?.edges)).toBe(true);
      expect(c.syndicationGraph?.provenance.version).toBe("syndication-graph-v1");
    }
    const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [] });
    const { req } = await harness(store);
    const story = pipeline.stories.find((s) => s.sourceId === "the-guardian")!;
    const doss = await req("GET", `/api/v1/stories/${story.id}?mode=full`);
    expect(doss.status).toBe(200);
    expect(doss.json.story.ownership.groupId).toBe("guardian-media-group");
    expect(doss.json.story.ownership.groupName).toBe("Guardian Media Group");
    expect(doss.json.story.ownership.source).toBeTruthy();
    const feed = await req("GET", "/api/v1/feed?preset=balanced");
    expect(feed.status).toBe(200);
    expect(feed.json.items[0].ownership.groupId).toBeTruthy();
    expect(feed.json.items[0].syndicationGraph.version).toBe("syndication-graph-v1");
    const clusterDoss = await req("GET", `/api/v1/stories/${feed.json.items[0].clusterId}?mode=full`);
    expect(clusterDoss.json.cluster.syndicationGraph.version).toBe("syndication-graph-v1");
    const sources = await req("GET", "/api/v1/sources");
    expect(sources.json.ownershipGraph.version).toBe(OWNERSHIP_GRAPH_VERSION);
    expect(sources.json.ownershipGraph.owners.some((o: any) => o.ownerId === "reach" && o.activeSourceIds.includes("daily-express"))).toBe(true);
  });

  it("uses independent owners in cluster diversity: same-owner sister titles produce lower diversity than cross-owner coverage", () => {
    const sunP = customPublisher("the-sun", "The Sun", "News UK");
    const timesP = customPublisher("the-times", "The Times", "News UK");
    const guardP = customPublisher("the-guardian", "The Guardian", "Guardian Media Group");
    const sunF = customFeed("the-sun");
    const timesF = customFeed("the-times");
    const guardF = customFeed("the-guardian");
    const sameOwner = runPipeline(
      [
        rawItem(sunF, sunP, "Council approves transport plan for city region", "g1", "Councillors voted on the plan."),
        rawItem(timesF, timesP, "Transport plan for city region approved by council", "g2", "The council approved the transport plan."),
      ],
      { now: NOW, publishers: [sunP, timesP], feeds: [sunF, timesF] },
    );
    const crossOwner = runPipeline(
      [
        rawItem(sunF, sunP, "Council approves transport plan for city region", "g1", "Councillors voted on the plan."),
        rawItem(guardF, guardP, "Transport plan for city region approved by council", "g2", "The council approved the transport plan."),
      ],
      { now: NOW, publishers: [sunP, guardP], feeds: [sunF, guardF] },
    );
    const clusterSame = sameOwner.clusters.find((c) => c.sourceIds.length >= 2);
    const clusterCross = crossOwner.clusters.find((c) => c.sourceIds.length >= 2);
    expect(clusterSame, "same-owner stories should cluster").toBeTruthy();
    expect(clusterCross, "cross-owner stories should cluster").toBeTruthy();
    expect(clusterSame!.scores!.diversity).toBeLessThan(clusterCross!.scores!.diversity);
    // Same-owner coverage also collapses to one corroboration origin, cross-owner keeps two.
    expect(clusterSame!.corroboration!.independentOriginCount).toBe(1);
    expect(clusterCross!.corroboration!.independentOriginCount).toBe(2);
  });
});

describe("Raw payload archive in content-addressed private R2 + D1 metadata (PRJ-6089)", () => {
  it("stores identical payloads once, compresses, restores, links articles, enforces private admin access and purge", async () => {
    const body = fixture("rss/bbc-world.xml");
    const bytes = new TextEncoder().encode(body);
    const expectedHash = await sha256BytesHex(bytes);
    expect(expectedHash).toMatch(/^[a-f0-9]{64}$/);
    const bucket = new MemoryRawArchiveBucket();
    const store = new MemoryStore();
    const first = await archiveRawPayload({ store, bucket, feedId: "bbc-news-world-rss", sourceId: "bbc-news", body, contentType: "application/rss+xml", fetchedAt: "2026-12-28T12:30:00Z", now: NOW });
    expect(first.archived).toBe(true);
    expect(first.deduped).toBe(false);
    expect(first.compressed).toBe(true);
    expect(first.record.contentHash).toBe(expectedHash);
    expect(first.record.encoding).toBe("gzip");
    expect(first.record.bytes).toBeLessThan(first.record.originalBytes);
    expect(first.record.originalBytes).toBe(bytes.byteLength);
    expect(first.record.r2Key).toBe(`raw/sha256/${expectedHash.slice(0, 2)}/${expectedHash}.gz`);
    expect(first.record.expiresAt).toBe("2027-01-27T12:30:00.000Z");
    // Same payload again (even from another feed) -> deduped, no second put.
    const second = await archiveRawPayload({ store, bucket, feedId: "guardian-world-rss", sourceId: "the-guardian", body, contentType: "application/xml", fetchedAt: "2026-12-28T12:35:00Z", now: NOW });
    expect(second.deduped).toBe(true);
    expect(second.archived).toBe(false);
    expect(second.record.contentHash).toBe(expectedHash);
    expect(bucket.puts).toBe(1);
    expect(bucket.size).toBe(1);
    expect(await store.listRawArchive()).toHaveLength(1);
    // Restore reads archive and decompresses back to the exact bytes.
    const restored = await restoreRawArchive({ store, bucket, contentHash: expectedHash });
    expect(restored?.body).toBe(body);
    expect(parseFeedXml(restored!.body, bbcFeed.url)).toHaveLength(8);
    // Small payloads skip gzip and store identity.
    const tiny = await archiveRawPayload({ store, bucket, feedId: "bbc-news-world-rss", body: "ok", fetchedAt: "2026-12-28T12:30:00Z", now: NOW });
    expect(tiny.record.encoding).toBe("identity");
    expect(tiny.record.bytes).toBe(2);
  });

  it("wires archive into ingestion, traces articles to raw hash, exposes admin-only restore/list and purge", async () => {
    const bucket = new MemoryRawArchiveBucket();
    const store = new MemoryStore();
    const reg = { ...SOURCE_REGISTRY_SEED, feeds: [bbcFeed] };
    const fetcher = new SafeFetcher({
      perHostMinIntervalMs: 0,
      retries: 0,
      fetchImpl: async (url: string) => {
        if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /\n", { status: 200, headers: { "content-type": "text/plain" } });
        if (url === bbcFeed.url) return new Response(fixture("rss/bbc-world.xml"), { status: 200, headers: { "content-type": "application/rss+xml" } });
        return new Response("", { status: 404 });
      },
    });
    const summary = await runIngestion({ store, registry: reg, env: {}, now: () => NOW, fetcher, forceAll: true, archiveBucket: bucket });
    expect(summary.stories).toBe(8);
    const expectedHash = await sha256BytesHex(new TextEncoder().encode(fixture("rss/bbc-world.xml")));
    const stories = await store.listStories();
    expect(stories).toHaveLength(8);
    for (const s of stories) expect(s.rawHash).toBe(expectedHash);
    const rec = await store.getRawArchive(expectedHash);
    expect(rec?.contentHash).toBe(expectedHash);
    expect(rec?.feedId).toBe(bbcFeed.id);
    expect(rec?.contentType).toContain("xml");
    expect(rec?.encoding).toBe("gzip");
    const links = await store.listRawArchiveLinks(expectedHash);
    expect(links.map((l) => l.articleId).sort()).toEqual(stories.map((s) => s.id).sort());
    expect(bucket.puts).toBe(1);

    const { req, keys } = await harness(store, { archiveBucket: bucket });
    // Article dossier exposes the raw payload hash (full mode).
    const storyDoss = await req("GET", `/api/v1/stories/${stories[0].id}?mode=full`);
    expect(storyDoss.json.story.rawHash).toBe(expectedHash);

    // Archive is private: no anonymous access, non-admin forbidden, admin allowed.
    expect((await req("GET", "/api/v1/admin/archive")).status).toBe(401);
    expect((await req("GET", "/api/v1/admin/archive", { key: keys.reader })).status).toBe(403);
    expect((await req("GET", `/api/v1/admin/archive/${expectedHash}`, { key: keys.agent })).status).toBe(403);
    const list = await req("GET", "/api/v1/admin/archive", { key: keys.admin });
    expect(list.status).toBe(200);
    expect(list.json.counts.total).toBe(1);
    expect(list.json.archives[0].contentHash).toBe(expectedHash);
    expect(list.json.archives[0].linkedArticleIds).toEqual(links.map((l) => l.articleId).sort());
    expect(list.json.archives[0].bytes).toBeLessThan(list.json.archives[0].originalBytes);
    const meta = await req("GET", `/api/v1/admin/archive/${expectedHash}`, { key: keys.admin });
    expect(meta.json.restored).toBe(false);
    expect(meta.json.body).toBeUndefined();
    const rawRes = await req("GET", `/api/v1/admin/archive/${expectedHash}?raw=1`, { key: keys.admin });
    expect(rawRes.status).toBe(200);
    expect(rawRes.json.restored).toBe(true);
    expect(rawRes.json.body).toBe(fixture("rss/bbc-world.xml"));
    // No public archive route: the bucket is only reachable through admin endpoints.
    expect((await req("GET", `/api/v1/archive/${expectedHash}`)).status).toBe(404);

    // Retention: an expired record is purged (R2 object + metadata + links removed) by the admin purge endpoint.
    const oldHash = await sha256BytesHex(new TextEncoder().encode("expired raw payload"));
    const old = await archiveRawPayload({ store, bucket, feedId: bbcFeed.id, body: "expired raw payload", fetchedAt: "2026-10-01T00:00:00Z", now: NOW, retentionDays: 30 });
    expect(old.record.contentHash).toBe(oldHash);
    expect((await store.getRawArchive(oldHash))?.expiresAt).toBe("2026-10-31T00:00:00.000Z");
    await store.linkRawArchive(oldHash, "st_old");
    const purge = await req("POST", "/api/v1/admin/archive/purge", { key: keys.admin });
    expect(purge.status).toBe(200);
    expect(purge.json.checked).toBe(2);
    expect(purge.json.purged).toBe(1);
    expect(purge.json.purgedHashes).toEqual([oldHash]);
    expect(await store.getRawArchive(oldHash)).toBeUndefined();
    expect(bucket.has(old.record.r2Key)).toBe(false);
    expect(await store.listRawArchiveLinks(oldHash)).toEqual([]);
    expect(await store.getRawArchive(expectedHash)).toBeTruthy();
    expect((await req("GET", `/api/v1/admin/archive/${oldHash}?raw=1`, { key: keys.admin })).status).toBe(404);
    const audit = await req("GET", "/api/v1/admin/audit", { key: keys.admin });
    expect(JSON.stringify(audit.json)).toContain("archive.purge");
  });
});

describe("Agent cost analytics, budgets, anomaly alerts and runaway-job kill switch (PRJ-6210)", () => {
  it("prices models, estimates costs and defines cheaper fallback + budget policy", () => {
    expect(priceForModel("deterministic").tier).toBe("free");
    expect(priceForModel("gpt-4o").tier).toBe("premium");
    expect(priceForModel("openai/gpt-4o-mini").tier).toBe("cheap");
    expect(priceForModel("unknown-model-x").tier).toBe("standard");
    expect(estimateCostUsd({ model: "deterministic", inputTokens: 100000, outputTokens: 50000 })).toBe(0);
    expect(estimateCostUsd({ model: "gpt-4o", inputTokens: 1_000_000, outputTokens: 0 })).toBe(2.5);
    expect(estimateCostUsd({ model: "gpt-4o-mini", inputTokens: 1000, outputTokens: 500 })).toBeCloseTo(0.00045, 6);
    expect(cheaperFallbackFor("gpt-4o")).toMatchObject({ recommendedModel: "gpt-4o-mini", action: "switch_cheaper_model" });
    expect(cheaperFallbackFor("claude-opus-4").recommendedModel).toBe("claude-haiku");
    expect(cheaperFallbackFor("gpt-4o-mini")).toMatchObject({ recommendedModel: "deterministic", action: "switch_cheaper_model" });
    expect(cheaperFallbackFor("deterministic")).toMatchObject({ recommendedModel: "deterministic", action: "deterministic_only" });
    const p = resolveCostBudgetPolicy({ AGENT_DAILY_BUDGET_USD: "2", AGENT_JOB_BUDGET_USD: "0.5", AGENT_BUDGET_ALERT_RATIO: "0.75", AGENT_JOB_MAX_EVENTS: "5" });
    expect(p).toMatchObject({ dailyBudgetUsd: 2, jobBudgetUsd: 0.5, alertRatio: 0.75, maxEventsPerJob: 5, zeroSpendMode: true });
    const approved = resolveCostBudgetPolicy({ AI_SPEND_APPROVED: "true", AI_SPEND_CAP_USD: "5" });
    expect(approved.zeroSpendMode).toBe(false);
    // Pure dashboard: 80% alert + fallback switch, exceeded -> pause, anomaly, job budget.
    const nowIso = "2026-12-28T12:30:00.000Z";
    const ev = (id: string, usd: number, jobId: string, agent = "a1") => ({ eventId: id, ts: "2026-12-28T10:00:00.000Z", day: "2026-12-28", agent, jobId, runId: null, task: null, provider: "openai", model: "gpt-4o", inputTokens: 1000, outputTokens: 500, usd });
    const policy = { dailyBudgetUsd: 1, jobBudgetUsd: 0.25, alertRatio: 0.8, maxEventsPerJob: 10, anomalyMultiplier: 4, zeroSpendMode: false };
    const at80 = buildCostDashboard({ events: [ev("e1", 0.8, "j1")], day: "2026-12-28", policy, nowIso });
    expect(at80.byAgent[0].usageRatio).toBe(0.8);
    expect(at80.byAgent[0].alertAt80).toBe(true);
    expect(at80.alerts.map((a) => a.code)).toEqual(expect.arrayContaining(["budget_warning_80", "job_budget_exceeded"]));
    expect(at80.byAgent[0].fallback).toMatchObject({ active: true, trigger: "budget_warning", recommendedModel: "gpt-4o-mini", action: "switch_cheaper_model" });
    const over = buildCostDashboard({ events: [ev("e1", 1.1, "j1")], day: "2026-12-28", policy, nowIso });
    expect(over.alerts.map((a) => a.code)).toContain("budget_exceeded");
    expect(over.byAgent[0].fallback).toMatchObject({ active: true, trigger: "budget_exceeded", recommendedModel: "deterministic", action: "pause_paid_ai" });
    const anomaly = buildCostDashboard({
      events: [ev("e1", 0.05, "j1"), ev("e2", 0.05, "j2"), ev("e3", 0.5, "j3")],
      day: "2026-12-28",
      policy: { ...policy, jobBudgetUsd: 1 },
      nowIso,
    });
    expect(anomaly.alerts.map((a) => a.code)).toContain("anomalous_job");
    expect(anomaly.alerts.find((a) => a.code === "anomalous_job")?.jobId).toBe("j3");
  });

  it("tracks per-agent/job costs, alerts at 80% budget, recommends cheaper fallback, and blocks runaway jobs", async () => {
    const store = new MemoryStore();
    const now = () => new Date("2026-12-28T12:30:00Z");
    const env = { AI_SPEND_APPROVED: "true", AI_SPEND_CAP_USD: "5", AGENT_DAILY_BUDGET_USD: "1", AGENT_JOB_BUDGET_USD: "1", AGENT_JOB_MAX_EVENTS: "3" };
    const { req, keys } = await harness(store, { env, now });
    // Auth requirements.
    expect((await req("POST", "/api/v1/agents/cost/events", { body: { model: "gpt-4o" } })).status).toBe(401);
    expect((await req("GET", "/api/v1/admin/cost/dashboard", { key: keys.agent })).status).toBe(403);
    expect((await req("GET", "/api/v1/admin/cost/dashboard")).status).toBe(401);

    // Below 80%: accepted, no budget warning yet.
    const r1 = await req("POST", "/api/v1/agents/cost/events", { key: keys.agent, body: { jobId: "job-1", runId: "run-1", model: "gpt-4o", inputTokens: 1000, outputTokens: 500, usd: 0.5 } });
    expect(r1.status).toBe(201);
    expect(r1.json.accepted).toBe(true);
    expect(r1.json.event.agent).toBe("meme-agent");
    expect(r1.json.day).toBe("2026-12-28");
    expect(r1.json.budget.agent).toBe("meme-agent");
    expect(r1.json.budget.alertAt80).toBe(false);
    expect(r1.json.alerts.map((a: any) => a.code)).not.toContain("budget_warning_80");
    expect(r1.json.fallback.active).toBe(false);

    // Reaching 80%: alert budget_warning_80 and switch to cheaper model fallback.
    const r2 = await req("POST", "/api/v1/agents/cost/events", { key: keys.agent, body: { jobId: "job-1", runId: "run-1", model: "gpt-4o", inputTokens: 1000, outputTokens: 500, usd: 0.3 } });
    expect(r2.status).toBe(201);
    expect(r2.json.budget.alertAt80).toBe(true);
    expect(r2.json.budget.status).toBe("warning");
    expect(r2.json.alerts.map((a: any) => a.code)).toContain("budget_warning_80");
    const warn = r2.json.alerts.find((a: any) => a.code === "budget_warning_80");
    expect(warn.severity).toBe("warning");
    expect(warn.thresholdUsd).toBeCloseTo(0.8, 6);
    expect(r2.json.fallback).toMatchObject({ active: true, trigger: "budget_warning", recommendedModel: "gpt-4o-mini", action: "switch_cheaper_model" });
    expect((await req("GET", "/api/v1/admin/cost/dashboard?day=2026-12-28", { key: keys.admin })).json.byAgent[0].alertAt80).toBe(true);

    // Exceeding daily budget: budget_exceeded + pause paid AI.
    const r3 = await req("POST", "/api/v1/agents/cost/events", { key: keys.agent, body: { jobId: "job-2", model: "gpt-4o", inputTokens: 1000, outputTokens: 500, usd: 0.35 } });
    expect(r3.status).toBe(201);
    expect(r3.json.alerts.map((a: any) => a.code)).toEqual(expect.arrayContaining(["budget_warning_80", "budget_exceeded"]));
    expect(r3.json.fallback).toMatchObject({ active: true, trigger: "budget_exceeded", recommendedModel: "deterministic", action: "pause_paid_ai" });

    // Dashboard: daily totals, per-agent, per-job, per-model, alerts, fallback rules, kill switch state.
    const dash = await req("GET", "/api/v1/admin/cost/dashboard?day=2026-12-28", { key: keys.admin });
    expect(dash.status).toBe(200);
    expect(dash.json.version).toBe("agent-cost-v1");
    expect(dash.json.totals.usd).toBeCloseTo(1.15, 6);
    expect(dash.json.byAgent[0]).toMatchObject({ agent: "meme-agent", events: 3, jobs: 2, status: "exceeded" });
    expect(dash.json.byJob.map((j: any) => j.jobId)).toEqual(["job-1", "job-2"]);
    expect(dash.json.byModel[0].model).toBe("gpt-4o");
    expect(dash.json.byModel[0].inputTokens).toBe(3000);
    expect(dash.json.fallbackRules[0].active).toBe(true);
    expect(dash.json.killSwitch).toMatchObject({ active: false, maxEventsPerJob: 3 });
    // Day filter: a day with no events yields empty dashboard.
    const otherDay = await req("GET", "/api/v1/admin/cost/dashboard?day=2026-12-27", { key: keys.admin });
    expect(otherDay.json.totals.events).toBe(0);
    expect(otherDay.json.byAgent).toEqual([]);

    // Idempotent event recording via Idempotency-Key (same event not double counted).
    const i1 = await req("POST", "/api/v1/agents/cost/events", { key: keys.agent, headers: { "Idempotency-Key": "cost-evt-idem-1" }, body: { jobId: "job-idem", model: "deterministic", inputTokens: 10, outputTokens: 5, usd: 0 } });
    const i2 = await req("POST", "/api/v1/agents/cost/events", { key: keys.agent, headers: { "Idempotency-Key": "cost-evt-idem-1" }, body: { jobId: "job-idem", model: "deterministic", inputTokens: 10, outputTokens: 5, usd: 0 } });
    expect(i1.status).toBe(201);
    expect(i2.status).toBe(201);
    expect(i1.json.event.eventId).toBe(i2.json.event.eventId);
    expect((await store.listCostEvents({ jobId: "job-idem" })).length).toBe(1);

    // Runaway-job kill switch: 4th event for job-runaway trips the cap and blocks further events.
    const jr1 = await req("POST", "/api/v1/agents/cost/events", { key: keys.agent, body: { jobId: "job-runaway", model: "deterministic", inputTokens: 100, outputTokens: 50 } });
    const jr2 = await req("POST", "/api/v1/agents/cost/events", { key: keys.agent, body: { jobId: "job-runaway", model: "deterministic", inputTokens: 100, outputTokens: 50 } });
    const jr3 = await req("POST", "/api/v1/agents/cost/events", { key: keys.agent, body: { jobId: "job-runaway", model: "deterministic", inputTokens: 100, outputTokens: 50 } });
    expect([jr1.json.accepted, jr2.json.accepted, jr3.json.accepted]).toEqual([true, true, true]);
    const jr4 = await req("POST", "/api/v1/agents/cost/events", { key: keys.agent, body: { jobId: "job-runaway", model: "deterministic", inputTokens: 100, outputTokens: 50 } });
    expect(jr4.status).toBe(201);
    expect(jr4.json.accepted).toBe(false);
    expect(jr4.json.blocked).toBe(true);
    expect(jr4.json.reason).toBe("runaway_job_killed");
    expect(jr4.json.killSwitch).toMatchObject({ active: true, jobId: "job-runaway" });
    expect(jr4.json.alerts[0].code).toBe("runaway_job_killed");
    const jr5 = await req("POST", "/api/v1/agents/cost/events", { key: keys.agent, body: { jobId: "job-runaway", model: "deterministic" } });
    expect(jr5.json.accepted).toBe(false);
    expect(jr5.json.reason).toBe("job_killed");
    expect((await store.listCostEvents({ jobId: "job-runaway" })).length).toBe(3);
    const dashKilled = await req("GET", "/api/v1/admin/cost/dashboard?day=2026-12-28", { key: keys.admin });
    expect(dashKilled.json.killSwitch.active).toBe(true);
    expect(dashKilled.json.killSwitch.killedJobs[0].jobId).toBe("job-runaway");
    expect(dashKilled.json.byJob.find((j: any) => j.jobId === "job-runaway").killed).toBe(true);
    // Manual kill switch: kill job, blocked; clear, allowed again.
    expect((await req("POST", "/api/v1/admin/cost/kill", { key: keys.agent, body: { jobId: "job-manual" } })).status).toBe(403);
    const killed = await req("POST", "/api/v1/admin/cost/kill", { key: keys.admin, body: { jobId: "job-manual", reason: "unit test kill" } });
    expect(killed.status).toBe(200);
    expect(killed.json.killSwitch).toMatchObject({ jobId: "job-manual", active: true, killedBy: "opencode" });
    const blocked = await req("POST", "/api/v1/agents/cost/events", { key: keys.agent, body: { jobId: "job-manual", model: "deterministic" } });
    expect(blocked.json.blocked).toBe(true);
    expect(blocked.json.reason).toBe("job_killed");
    await req("POST", "/api/v1/admin/cost/kill", { key: keys.admin, body: { jobId: "job-manual", kill: false } });
    const allowedAgain = await req("POST", "/api/v1/agents/cost/events", { key: keys.agent, body: { jobId: "job-manual", model: "deterministic" } });
    expect(allowedAgain.json.accepted).toBe(true);
    const audit = await req("GET", "/api/v1/admin/audit", { key: keys.admin });
    expect(JSON.stringify(audit.json)).toContain("cost.runaway_job_killed");
    expect(JSON.stringify(audit.json)).toContain("cost.job_killed");
    // Zero-spend policy alert (default env) when paid spend is recorded without approval.
    const storeZero = new MemoryStore();
    const zeroH = await harness(storeZero, { env: { AGENT_DAILY_BUDGET_USD: "10" }, now });
    const z1 = await zeroH.req("POST", "/api/v1/agents/cost/events", { key: zeroH.keys.agent, body: { jobId: "p", model: "gpt-4o", inputTokens: 1000, outputTokens: 500, usd: 0.1 } });
    expect(z1.json.alerts.map((a: any) => a.code)).toContain("zero_spend_violation");
    expect(z1.json.fallback).toMatchObject({ active: true, trigger: "zero_spend_policy", action: "deterministic_only", recommendedModel: "deterministic" });
    const zeroDash = await zeroH.req("GET", "/api/v1/admin/cost/dashboard?day=2026-12-28", { key: zeroH.keys.admin });
    expect(zeroDash.json.policy.zeroSpendMode).toBe(true);
    expect(zeroDash.json.alerts.map((a: any) => a.code)).toContain("zero_spend_violation");
  });
});

describe("Status page and incident communication templates with approval chain (PRJ-6217)", () => {
  it("ships templates for every incident type, renders placeholders, enforces pending roles and passes the <30 min drill", () => {
    expect(INCIDENT_TYPES).toEqual(["outage", "correction", "breach", "moderation_error"]);
    for (const type of INCIDENT_TYPES) {
      const tpl = INCIDENT_TEMPLATES[type];
      expect(tpl.approvalChain.length).toBeGreaterThanOrEqual(2);
      expect(tpl.approvalChain).toEqual(INCIDENT_APPROVAL_CHAINS[type]);
      expect(tpl.targetPublishMinutes).toBe(30);
      expect(tpl.channels.length).toBeGreaterThan(0);
      for (const phase of ["initial", "update", "resolution"] as const) {
        const r = renderIncidentTemplate(type, phase, { title: "Test incident", affected: "BiasLens API", details: "Details here." });
        if (phase === "initial") expect(r.message).toContain("BiasLens API");
        expect(r.message.length).toBeGreaterThan(20);
        expect(r.message).not.toMatch(/\{[a-z]+\}/);
        expect(r.message).toContain("Details here.");
        expect(r.subject.length).toBeGreaterThan(3);
        expect(r.approvalChain).toEqual(INCIDENT_APPROVAL_CHAINS[type]);
      }
      const drill = runIncidentDrill({ type });
      expect(drill.type).toBe(type);
      expect(drill.targetPublishMinutes).toBe(30);
      expect(drill.elapsedMinutes).toBeLessThan(30);
      expect(drill.withinTarget).toBe(true);
      expect(drill.steps.some((s) => s.action === "published")).toBe(true);
      expect(drill.steps.filter((s) => s.action === "approved").map((s) => s.actorRole)).toEqual(INCIDENT_APPROVAL_CHAINS[type]);
      expect(drill.message).not.toMatch(/\{[a-z]+\}/);
    }
    expect(INCIDENT_APPROVAL_CHAINS.breach).toEqual(["security_lead", "legal", "comms_lead"]);
    expect(INCIDENT_APPROVAL_CHAINS.moderation_error).toEqual(["editor", "trust_safety_lead"]);
    expect(pendingApprovalRoles(["a", "b", "c"], [{ role: "a", approver: "x", at: "2026-12-28T00:00:00Z" }])).toEqual(["b", "c"]);
    // Drill script is runnable and emits JSON with a <30 min publish.
    const cli = spawnSync(process.execPath, [path.join(root, "node_modules/tsx/dist/cli.mjs"), path.join(root, "scripts/status-drill.ts"), "--type", "breach", "--json"], { cwd: root, encoding: "utf8", timeout: 60_000 });
    expect(cli.status, cli.stderr).toBe(0);
    const parsed = JSON.parse(cli.stdout);
    expect(parsed.type).toBe("breach");
    expect(parsed.elapsedMinutes).toBeLessThan(30);
    expect(parsed.withinTarget).toBe(true);
    // Drill report artifact exists and records the pass.
    const report = readFileSync(path.join(root, "docs/ops/STATUS_DRILL_REPORT.md"), "utf8");
    expect(report).toContain("PASS");
    expect(report).toContain("target < 30 minutes");
    expect(report).toContain("Approval chain");
  });

  it("serves a public status page/JSON, gates incident drafts behind the approval chain and publishes approved updates", async () => {
    const pipeline = fixturePipeline();
    const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [] });
    const { req, keys } = await harness(store);
    // Public status page + JSON before any incident.
    const page0 = await req("GET", "/status");
    expect(page0.status).toBe(200);
    expect(page0.headers.get("content-type")).toContain("text/html");
    expect(page0.text).toContain("BiasLens status");
    expect(page0.text).toContain("All systems operational");
    expect(page0.text).toContain("Feed ingestion");
    const rss0 = await req("GET", "/status.xml");
    expect(rss0.status).toBe(200);
    expect(rss0.text).toContain("<rss version=\"2.0\">");
    const pub0 = await req("GET", "/api/v1/status/incidents");
    expect(pub0.status).toBe(200);
    expect(pub0.json.version).toBe("status-page-v1");
    expect(pub0.json.status).toBe("operational");
    expect(pub0.json.components.map((c: any) => c.id)).toEqual(["api", "ingestion", "freshness", "sources"]);
    expect(pub0.json.templates).toHaveLength(4);
    expect(pub0.json.recentUpdates).toEqual([]);

    // Incident creation is admin-only.
    expect((await req("POST", "/api/v1/admin/incidents", { body: { type: "outage", title: "x" } })).status).toBe(401);
    expect((await req("POST", "/api/v1/admin/incidents", { key: keys.reader, body: { type: "outage", title: "x" } })).status).toBe(403);
    expect((await req("POST", "/api/v1/admin/incidents", { key: keys.admin, body: { type: "bogus", title: "Something happened" } })).status).toBe(400);
    const created = await req("POST", "/api/v1/admin/incidents", {
      key: keys.admin,
      body: { type: "outage", severity: "sev2", title: "Feed ingestion delayed after upstream outage", affected: ["BiasLens API", "Feed ingestion"], details: "We are failing over to backup feeds." },
    });
    expect(created.status).toBe(201);
    expect(created.json.incident.status).toBe("investigating");
    expect(created.json.incident.approvalChain).toEqual(["incident_commander", "comms_lead"]);
    expect(created.json.update.publishState).toBe("pending_approval");
    expect(created.json.update.approvals).toEqual([]);
    expect(created.json.pendingRoles).toEqual(["incident_commander", "comms_lead"]);
    expect(created.json.update.message).toContain("BiasLens API, Feed ingestion");
    const incidentId = created.json.incident.incidentId as string;
    const updateId = created.json.update.updateId as string;

    // Draft is not public yet, but the open incident marks the status degraded.
    const pubDraft = await req("GET", "/api/v1/status/incidents");
    expect(pubDraft.json.recentUpdates).toEqual([]);
    expect(pubDraft.json.status).toBe("degraded");
    expect(pubDraft.json.activeIncidents[0].publishedUpdates).toEqual([]);
    const pageDraft = await req("GET", "/status");
    expect(pageDraft.text).toContain("Feed ingestion delayed after upstream outage");
    expect(pageDraft.text).not.toContain("We are failing over to backup feeds.");

    // Approval chain: non-admin forbidden, wrong role rejected, duplicate rejected.
    expect((await req("POST", `/api/v1/admin/incidents/${incidentId}/updates/${updateId}/approve`, { key: keys.agent, body: { role: "incident_commander" } })).status).toBe(403);
    const wrongRole = await req("POST", `/api/v1/admin/incidents/${incidentId}/updates/${updateId}/approve`, { key: keys.admin, body: { role: "legal" } });
    expect(wrongRole.status).toBe(400);
    const a1 = await req("POST", `/api/v1/admin/incidents/${incidentId}/updates/${updateId}/approve`, { key: keys.admin, body: { role: "incident_commander", approver: "humza" } });
    expect(a1.status).toBe(200);
    expect(a1.json.published).toBe(false);
    expect(a1.json.pendingRoles).toEqual(["comms_lead"]);
    expect((await req("POST", `/api/v1/admin/incidents/${incidentId}/updates/${updateId}/approve`, { key: keys.admin, body: { role: "incident_commander" } })).status).toBe(409);
    const a2 = await req("POST", `/api/v1/admin/incidents/${incidentId}/updates/${updateId}/approve`, { key: keys.admin, body: { role: "comms_lead", approver: "comms" } });
    expect(a2.status).toBe(200);
    expect(a2.json.published).toBe(true);
    expect(a2.json.pendingRoles).toEqual([]);
    expect(a2.json.update.publishState).toBe("published");
    expect(a2.json.update.publishedAt).toBeTruthy();
    // Already published update cannot be approved again.
    expect((await req("POST", `/api/v1/admin/incidents/${incidentId}/updates/${updateId}/approve`, { key: keys.admin, body: { role: "comms_lead" } })).status).toBe(409);

    // Published update appears on public JSON/HTML/RSS with approvals.
    const pub1 = await req("GET", "/api/v1/status/incidents");
    expect(pub1.json.recentUpdates).toHaveLength(1);
    expect(pub1.json.recentUpdates[0]).toMatchObject({ updateId, incidentId, status: "investigating" });
    expect(pub1.json.recentUpdates[0].message).toContain("We are failing over to backup feeds.");
    expect(pub1.json.recentUpdates[0].approvals.map((x: any) => x.role)).toEqual(["incident_commander", "comms_lead"]);
    const page1 = await req("GET", "/status");
    expect(page1.text).toContain("We are failing over to backup feeds.");
    const rss1 = await req("GET", "/status.xml");
    expect(rss1.text).toContain(updateId);

    // Follow-up update (monitoring) uses rendered template, then resolved update; approval publishes and closes incident.
    const upd2 = await req("POST", `/api/v1/admin/incidents/${incidentId}/updates`, { key: keys.admin, body: { status: "monitoring", details: "Backup feeds are live." } });
    expect(upd2.status).toBe(201);
    expect(upd2.json.update.status).toBe("monitoring");
    expect(upd2.json.update.publishState).toBe("pending_approval");
    expect(upd2.json.update.message).toContain("Backup feeds are live.");
    const u2id = upd2.json.update.updateId as string;
    await req("POST", `/api/v1/admin/incidents/${incidentId}/updates/${u2id}/approve`, { key: keys.admin, body: { role: "incident_commander" } });
    await req("POST", `/api/v1/admin/incidents/${incidentId}/updates/${u2id}/approve`, { key: keys.admin, body: { role: "comms_lead" } });
    const upd3 = await req("POST", `/api/v1/admin/incidents/${incidentId}/updates`, { key: keys.admin, body: { status: "resolved", details: "All feeds are polling normally again." } });
    expect(upd3.json.update.message).toContain("This incident is resolved");
    const u3id = upd3.json.update.updateId as string;
    const r3a = await req("POST", `/api/v1/admin/incidents/${incidentId}/updates/${u3id}/approve`, { key: keys.admin, body: { role: "incident_commander" } });
    expect(r3a.json.published).toBe(false);
    const r3b = await req("POST", `/api/v1/admin/incidents/${incidentId}/updates/${u3id}/approve`, { key: keys.admin, body: { role: "comms_lead" } });
    expect(r3b.json.published).toBe(true);
    expect(r3b.json.incident.status).toBe("resolved");
    expect(r3b.json.incident.resolvedAt).toBeTruthy();
    const pub2 = await req("GET", "/api/v1/status/incidents");
    expect(pub2.json.status).toBe("operational");
    expect(pub2.json.activeIncidents).toEqual([]);
    expect(pub2.json.recentUpdates.length).toBe(3);
    expect(pub2.json.recentUpdates.some((u: any) => u.status === "resolved")).toBe(true);

    // Admin list/detail, audit trail and correction/breach chains.
    const adminList = await req("GET", "/api/v1/admin/incidents", { key: keys.admin });
    expect(adminList.json.incidents).toHaveLength(1);
    expect(adminList.json.incidents[0].updates).toHaveLength(3);
    const detail = await req("GET", `/api/v1/admin/incidents/${incidentId}`, { key: keys.admin });
    expect(detail.json.pendingUpdateIds).toEqual([]);
    const breach = await req("POST", "/api/v1/admin/incidents", { key: keys.admin, body: { type: "breach", title: "Credential exposure drill", summary: "Drill only", affected: "API keys" } });
    expect(breach.json.incident.approvalChain).toEqual(["security_lead", "legal", "comms_lead"]);
    expect(breach.json.incident.severity).toBe("sev1");
    const breachId = breach.json.incident.incidentId as string;
    const breachUpdateId = breach.json.update.updateId as string;
    for (const role of ["security_lead", "legal", "comms_lead"]) {
      const res = await req("POST", `/api/v1/admin/incidents/${breachId}/updates/${breachUpdateId}/approve`, { key: keys.admin, body: { role } });
      expect(res.status).toBe(200);
    }
    expect((await req("GET", "/status")).text).toContain("Credential exposure drill");
    const audit = await req("GET", "/api/v1/admin/audit", { key: keys.admin });
    expect(JSON.stringify(audit.json)).toContain("incident.created");
    expect(JSON.stringify(audit.json)).toContain("incident.update_published");
    // Persistence via public store read (incident + update records stored in the store abstraction).
    const storedIncidents = (await store.listIncidents()) as IncidentRecord[];
    const storedUpdates = (await store.listIncidentUpdates()) as IncidentUpdateRecord[];
    expect(storedIncidents.length).toBe(2);
    expect(storedUpdates.length).toBe(4);
  });
});

describe("Dependency vulnerability scanning (SCA), SBOM and patch SLA gates (PRJ-6204)", () => {
  it("classifies audit reports, blocks criticals in CI, ships a deterministic CycloneDX SBOM and documents the SLA", async () => {
    // @ts-expect-error - plain .mjs helper scripts have no type declarations
    const vulns: any = await import(`../../../scripts/check-vulns.mjs`);
    // @ts-expect-error - plain .mjs helper scripts have no type declarations
    const sbomMod: any = await import(`../../../scripts/generate-sbom.mjs`);
    const critical = fixtureJson("security/npm-audit-critical.json");
    const highOnly = fixtureJson("security/npm-audit-high-only.json");
    const clean = fixtureJson("security/npm-audit-clean.json");
    const rc = vulns.classifyAuditReport(critical);
    expect(rc.version).toBe("vuln-audit-v1");
    expect(rc.counts).toEqual({ info: 0, low: 0, moderate: 1, high: 1, critical: 1 });
    expect(rc.total).toBe(3);
    expect(rc.highestSeverity).toBe("critical");
    expect(rc.blocksCi).toBe(true);
    expect(rc.blockingCount).toBe(1);
    expect(rc.advisories[0]).toMatchObject({ name: "minimist", severity: "critical", fixAvailable: "available" });
    expect(rc.patchSlaDays).toEqual({ critical: 7, high: 30, moderate: 90, low: 90 });
    const rh = vulns.classifyAuditReport(highOnly);
    expect(rh.blocksCi).toBe(false); // criticals block CI by default; highs do not
    expect(rh.counts.high).toBe(1);
    const rhf = vulns.classifyAuditReport(highOnly, { failOn: "high" });
    expect(rhf.blocksCi).toBe(true);
    const rclean = vulns.classifyAuditReport(clean);
    expect(rclean.total).toBe(0);
    expect(rclean.blocksCi).toBe(false);
    const unavailable = vulns.classifyAuditReport({ error: { code: "ENOTFOUND", summary: "offline" } });
    expect(unavailable.scanUnavailable).toBe(true);
    expect(unavailable.blocksCi).toBe(false);

    // CLI exit codes using fixtures (offline-safe).
    const runScript = (script: string, args: string[]) =>
      spawnSync(process.execPath, [path.join(root, script), ...args], { cwd: root, encoding: "utf8", timeout: 60_000 });
    const critCli = runScript("scripts/check-vulns.mjs", ["--input", "fixtures/security/npm-audit-critical.json"]);
    expect(critCli.status).toBe(1);
    expect(critCli.stderr).toContain("CI blocks criticals");
    const highCli = runScript("scripts/check-vulns.mjs", ["--input", "fixtures/security/npm-audit-high-only.json"]);
    expect(highCli.status).toBe(0);
    const highFailCli = runScript("scripts/check-vulns.mjs", ["--input", "fixtures/security/npm-audit-high-only.json", "--fail-on", "high"]);
    expect(highFailCli.status).toBe(1);
    const cleanCli = runScript("scripts/check-vulns.mjs", ["--input", "fixtures/security/npm-audit-clean.json", "--json"]);
    expect(cleanCli.status).toBe(0);
    expect(JSON.parse(cleanCli.stdout).blocksCi).toBe(false);

    // SBOM: deterministic CycloneDX 1.5 generated from lockfile; committed file is current.
    const sbom = sbomMod.buildSbom(root);
    expect(sbom.bomFormat).toBe("CycloneDX");
    expect(sbom.specVersion).toBe("1.5");
    expect(sbom.serialNumber).toMatch(/^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(sbom.components.length).toBeGreaterThan(50);
    expect(sbom.components.filter((c: any) => c.scope === "required").length).toBeGreaterThan(0);
    const hono = sbom.components.find((c: any) => c.name === "hono");
    expect(hono).toMatchObject({ version: "5.0.6", scope: "required", purl: "pkg:npm/hono@5.0.6" });
    expect(hono.licenses[0].license.name).toBe("MIT");
    expect(sbom.components.some((c: any) => c.name === "react" && c.scope === "required")).toBe(true);
    expect(hono.externalReferences?.[0]?.type).toBe("vcs");
    expect(sbom.components.some((c: any) => c.name === "vite" && c.scope === "optional")).toBe(true);
    // Deterministic across calls.
    expect(sbomMod.serializeSbom(sbom)).toBe(sbomMod.serializeSbom(sbomMod.buildSbom(root)));
    expect(existsSync(path.join(root, "sbom.cdx.json"))).toBe(true);
    expect(readFileSync(path.join(root, "sbom.cdx.json"), "utf8").replace(/\r\n/g, "\n")).toBe(sbomMod.serializeSbom(sbom));
    const sbomCheck = runScript("scripts/generate-sbom.mjs", ["--check", "--out", "sbom.cdx.json"]);
    expect(sbomCheck.status, sbomCheck.stdout + sbomCheck.stderr).toBe(0);
    expect(sbomCheck.stdout).toContain("up to date");

    // Wiring: npm scripts, CI steps, Dependabot update cadence, patch SLA docs.
    const pkgJson = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
    expect(pkgJson.scripts["check:vulns"]).toBe("node scripts/check-vulns.mjs");
    expect(pkgJson.scripts["check:sbom"]).toBe("node scripts/generate-sbom.mjs --check --out sbom.cdx.json");
    expect(pkgJson.scripts["sbom:write"]).toBe("node scripts/generate-sbom.mjs --out sbom.cdx.json");
    const ci = readFileSync(path.join(root, ".github/workflows/ci.yml"), "utf8");
    expect(ci).toContain("npm run check:vulns");
    expect(ci).toContain("npm run check:sbom");
    expect(ci).toContain("npm ci --no-audit --no-fund"); // pinned installs from package-lock
    const dependabot = readFileSync(path.join(root, ".github/dependabot.yml"), "utf8");
    expect(dependabot).toContain("package-ecosystem: npm");
    expect(dependabot).toContain("interval: weekly");
    const sla = readFileSync(path.join(root, "docs/ops/VULNERABILITY_SLA.md"), "utf8");
    expect(sla).toContain("PRJ-6204");
    expect(sla).toContain("Critical");
    expect(sla).toMatch(/7 days/i);
    expect(sla).toMatch(/30 days/i);
    expect(sla).toMatch(/90 days/i);
    expect(sla).toContain("npm run check:vulns");
    expect(sla).toContain("sbom.cdx.json");
  });
});
