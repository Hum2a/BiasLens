import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { SOURCE_REGISTRY_SEED, type Feed, type FeedItem, type Publisher } from "@biaslens/shared";
import { parseFeedXml, parseGdeltResponse } from "@biaslens/ingestion";
import { runPipeline } from "@biaslens/core";
import { createApp } from "../src/app";
import { MemoryStore } from "../src/store";
import { makeApiKeyRecord } from "../src/auth";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const fixture = (p: string) => readFileSync(path.join(root, "fixtures", p), "utf8");

async function setup() {
  const now = () => new Date("2026-12-28T12:30:00Z");
  const bySource = Object.fromEntries(SOURCE_REGISTRY_SEED.publishers.map((p) => [p.id, p]));
  const bbcFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;
  const guardianFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "guardian-world-rss")!;
  const gdeltFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "gdelt-doc")!;
  const raw: { item: FeedItem; feed: Feed; publisher: Publisher | undefined }[] = [];
  for (const item of parseFeedXml(fixture("rss/bbc-world.xml"), bbcFeed.url)) raw.push({ item, feed: bbcFeed, publisher: bySource[bbcFeed.sourceId] });
  for (const item of parseFeedXml(fixture("rss/guardian-atom.xml"), guardianFeed.url)) raw.push({ item, feed: guardianFeed, publisher: bySource[guardianFeed.sourceId] });
  for (const item of parseGdeltResponse(fixture("gdelt.json"))) raw.push({ item, feed: gdeltFeed, publisher: bySource[gdeltFeed.sourceId] });
  const pipeline = runPipeline(raw, { now: now(), publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds });
  const meme = await makeApiKeyRecord({ agent: "meme-agent", scopes: ["stories:read", "stories:claim", "feedback:write", "handoff:write"], key: "bl_live_meme_hardening_secret_01" });
  const other = await makeApiKeyRecord({ agent: "other-agent", scopes: ["stories:read", "stories:claim"], key: "bl_live_other_hardening_secret_2" });
  const admin = await makeApiKeyRecord({ agent: "opencode", scopes: ["admin", "stories:read"], key: "bl_live_admin_hardening_secret_03" });
  const keys = [meme.record, other.record, admin.record];
  const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: keys });
  const app = createApp({ store, env: { RATE_LIMIT_DISABLED: "1" }, now, apiKeys: keys });
  const req = async (method: string, p: string, opts: { key?: string; body?: unknown; headers?: Record<string, string> } = {}) => {
    const headers: Record<string, string> = { ...(opts.headers ?? {}) };
    if (opts.key) headers.Authorization = `Bearer ${opts.key}`;
    let body: string | undefined;
    if (opts.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(opts.body);
    }
    const res = await app.request(p, { method, headers, body });
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = text;
    }
    return { status: res.status, headers: res.headers, json, text };
  };
  return { req, pipeline, keys: { meme: meme.plaintext!, other: other.plaintext!, admin: admin.plaintext! } };
}

describe("ETag / cache headers (PRJ-5853)", () => {
  it("returns ETag + Cache-Control and 304 on matching If-None-Match", async () => {
    const { req } = await setup();
    const r1 = await req("GET", "/api/v1/feed?preset=meme-hunt");
    expect(r1.status).toBe(200);
    const etag = r1.headers.get("etag");
    expect(etag).toMatch(/^"[a-f0-9]{32}"$/);
    expect(r1.headers.get("cache-control")).toContain("public, max-age=30");
    expect(r1.headers.get("cache-control")).toContain("stale-while-revalidate=60");
    const r2 = await req("GET", "/api/v1/feed?preset=meme-hunt", { headers: { "If-None-Match": etag! } });
    expect(r2.status).toBe(304);
    expect(r2.text).toBe("");
    expect(r2.headers.get("etag")).toBe(etag);
    const r3 = await req("GET", "/api/v1/feed?preset=meme-hunt", { headers: { "If-None-Match": '"other"' } });
    expect(r3.status).toBe(200);
    const health = await req("GET", "/api/v1/health");
    expect(health.headers.get("etag")).toBeTruthy();
    expect((await req("GET", "/api/v1/health", { headers: { "If-None-Match": health.headers.get("etag")! } })).status).toBe(304);
  });

  it("marks authenticated responses private, no-store", async () => {
    const { req, keys } = await setup();
    const r = await req("GET", "/api/v1/claims/mine", { key: keys.meme });
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("private, no-store");
  });
});

describe("bulk endpoints get_stories + claim_batch (PRJ-5854)", () => {
  it("get_stories returns per-id dossiers with isolated errors (REST + MCP)", async () => {
    const { req, pipeline } = await setup();
    const cat = pipeline.clusters.find((c) => c.representativeHeadline.toLowerCase().includes("cat"))!;
    const budget = pipeline.clusters.find((c) => c.representativeHeadline.toLowerCase().includes("chancellor"))!;
    const res = await req("POST", "/api/v1/stories/batch", { body: { ids: [cat.id, "st_missing", budget.id], mode: "compact" } });
    expect(res.status).toBe(200);
    expect(res.json.requested).toBe(3);
    expect(res.json.ok).toBe(2);
    expect(res.json.items[0].ok).toBe(true);
    expect(res.json.items[0].story.id).toBe(cat.representativeArticleId);
    expect(res.json.items[1].ok).toBe(false);
    expect(res.json.items[1].error.code).toBe("NOT_FOUND");
    expect(res.json.items[2].ok).toBe(true);
    const mcp = await req("POST", "/api/v1/mcp", { body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_stories", arguments: { ids: [cat.id] } } } });
    expect(mcp.json.result.isError).toBe(false);
    expect(mcp.json.result.structuredContent.items[0].ok).toBe(true);
    const tooMany = await req("POST", "/api/v1/stories/batch", { body: { ids: Array.from({ length: 51 }, (_, i) => `st_x${i}`) } });
    expect(tooMany.status).toBe(400);
  });

  it("claim_batch isolates conflicts, supports idempotency and MCP parity", async () => {
    const { req, keys, pipeline } = await setup();
    const active = pipeline.clusters.filter((c) => c.lifecycle !== "archived" && (c.scores?.risk ?? 0) < 60);
    const a = active[0];
    const b = active[1];
    const first = await req("POST", `/api/v1/stories/${a.id}/claim`, { key: keys.other, body: {} });
    expect(first.status).toBe(200);
    const batch = await req("POST", "/api/v1/claims/batch", { key: keys.meme, headers: { "Idempotency-Key": "batch-1" }, body: { storyIds: [a.id, b.id], intent: "meme", ttlSeconds: 900 } });
    expect(batch.status).toBe(200);
    expect(batch.json.requested).toBe(2);
    expect(batch.json.claimed).toBe(1);
    expect(batch.json.failed).toBe(1);
    expect(batch.json.results[0].ok).toBe(false);
    expect(batch.json.results[0].error.code).toBe("CLAIM_CONFLICT");
    expect(batch.json.results[1].ok).toBe(true);
    expect(batch.json.results[1].claimId).toMatch(/^clm_/);
    const replay = await req("POST", "/api/v1/claims/batch", { key: keys.meme, headers: { "Idempotency-Key": "batch-1" }, body: { storyIds: [a.id, b.id], intent: "meme", ttlSeconds: 900 } });
    expect(replay.json.results[1].claimId).toBe(batch.json.results[1].claimId);
    const mcp = await req("POST", "/api/v1/mcp", { key: keys.meme, body: { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "claim_batch", arguments: { storyIds: [a.id] } } } });
    expect(mcp.json.result.isError).toBe(false);
    expect(mcp.json.result.structuredContent.failed).toBe(1);
  });
});

describe("inline search query syntax (PRJ-5990)", () => {
  it("supports source:, before:/after: and spectrum: filters and returns parsed query", async () => {
    const { req } = await setup();
    const src = await req("GET", "/api/v1/stories?q=" + encodeURIComponent("source:bbc-news"));
    expect(src.status).toBe(200);
    expect(src.json.query.sourceId).toBe("bbc-news");
    expect(src.json.items.length).toBeGreaterThan(0);
    expect(src.json.items.every((it: any) => it.cluster.sourceIds.includes("bbc-news"))).toBe(true);

    const left = await req("GET", "/api/v1/stories?q=" + encodeURIComponent("spectrum:left"));
    expect(left.status).toBe(200);
    expect(left.json.query.spectrum).toBe("left");
    expect(left.json.items.every((it: any) => it.cluster.bias.median <= -8)).toBe(true);

    const centre = await req("GET", "/api/v1/stories?q=" + encodeURIComponent("spectrum:centre source:the-guardian"));
    expect(centre.status).toBe(200);
    expect(centre.json.query.spectrum).toBe("centre");
    expect(centre.json.query.sourceId).toBe("the-guardian");
    expect(centre.json.items.every((it: any) => it.cluster.bias.median >= -8 && it.cluster.bias.median <= 8)).toBe(true);

    const dateFilter = await req("GET", "/api/v1/stories?q=" + encodeURIComponent("after:2026-12-28 before:2026-12-28"));
    expect(dateFilter.status).toBe(200);
    expect(dateFilter.json.query.since).toBe("2026-12-28T00:00:00.000Z");
    expect(dateFilter.json.query.until).toBe("2026-12-28T23:59:59.999Z");

    const feed = await req("GET", "/api/v1/feed?q=" + encodeURIComponent("source:bbc-news cat"));
    expect(feed.status).toBe(200);
    expect(feed.json.query.text).toBe("cat");
    expect(feed.json.query.sourceId).toBe("bbc-news");
    expect(feed.json.items.length).toBeGreaterThan(0);
    expect(feed.json.items.every((it: any) => it.url.includes("bbc.co.uk"))).toBe(true);

    const badDate = await req("GET", "/api/v1/stories?q=" + encodeURIComponent("before:not-a-date"));
    expect(badDate.status).toBe(400);
    expect(badDate.json.code).toBe("VALIDATION_ERROR");
    const badSpectrum = await req("GET", "/api/v1/stories?q=" + encodeURIComponent("spectrum:diagonal"));
    expect(badSpectrum.status).toBe(400);
  });

  it("returns recovery suggestions on zero results, including prefix/typo matches (PRJ-5989)", async () => {
    const { req } = await setup();
    const typo = await req("GET", "/api/v1/stories?q=" + encodeURIComponent("catz"));
    expect(typo.status).toBe(200);
    expect(typo.json.items.length).toBe(0);
    expect(typo.json.recovery).toBeTruthy();
    expect(typo.json.recovery.suggestions.length).toBeGreaterThan(0);
    expect(typo.json.recovery.fallbackRecent).toBe(false);
    const title = String(typo.json.recovery.suggestions[0].headline);
    expect(title.toLowerCase()).toContain("cat");
    expect(typeof typo.json.recovery.suggestions[0].clusterId).toBe("string");

    // unrelated gibberish falls back to recent stories
    const gib = await req("GET", "/api/v1/stories?q=" + encodeURIComponent("zzzqqqxy"));
    expect(gib.status).toBe(200);
    expect(gib.json.recovery.fallbackRecent).toBe(true);
    expect(gib.json.recovery.suggestions.length).toBeGreaterThan(0);

    // feed endpoint too (unmatched filter with no matches)
    const feed = await req("GET", "/api/v1/feed?q=" + encodeURIComponent("catz"));
    expect(feed.status).toBe(200);
    expect(feed.json.items.length).toBe(0);
    expect(feed.json.recovery.suggestions.length).toBeGreaterThan(0);

    // normal search has no recovery block
    const ok = await req("GET", "/api/v1/stories?q=cat");
    expect(ok.json.items.length).toBeGreaterThan(0);
    expect(ok.json.recovery).toBeUndefined();
  });

  it("explains search matches and applies deterministic sort orders (PRJ-5986)", async () => {
    const { req } = await setup();
    const q = encodeURIComponent("the");
    const rel = await req("GET", `/api/v1/stories?q=${q}&sort=relevance&limit=50`);
    expect(rel.status).toBe(200);
    expect(rel.json.sort).toBe("relevance");
    expect(rel.json.items.length).toBeGreaterThan(1);
    const relScores = rel.json.items.map((it: any) => it.match.score);
    expect([...relScores].sort((a, b) => b - a)).toEqual(relScores);
    for (const it of rel.json.items) {
      expect(it.match.terms).toEqual(["the"]);
      expect(it.match.fields.length).toBeGreaterThan(0);
      expect(["headline", "summary", "topic", "source"]).toContain(it.match.fields[0].field);
    }
    // Deterministic repeat
    const rel2 = await req("GET", `/api/v1/stories?q=${q}&sort=relevance&limit=50`);
    expect(rel2.json.items.map((i: any) => i.cluster.id)).toEqual(rel.json.items.map((i: any) => i.cluster.id));

    const recent = await req("GET", `/api/v1/stories?q=${q}&sort=recency&limit=50`);
    expect(recent.json.sort).toBe("recency");
    const seen = recent.json.items.map((it: any) => it.cluster.lastSeenAt);
    expect([...seen].sort((a, b) => b.localeCompare(a))).toEqual(seen);

    const spread = await req("GET", `/api/v1/stories?q=${q}&sort=spread&limit=50`);
    expect(spread.json.sort).toBe("spread");
    const spreads = spread.json.items.map((it: any) => it.cluster.bias.spread);
    expect([...spreads].sort((a, b) => b - a)).toEqual(spreads);

    const defaultSort = await req("GET", `/api/v1/stories?q=${q}&limit=50`);
    expect(defaultSort.json.sort).toBe("relevance");
    const bad = await req("GET", `/api/v1/stories?q=${q}&sort=sideways`);
    expect(bad.status).toBe(400);

    // Topic/summary matches are labelled and term matching is AND semantics
    const topic = await req("GET", `/api/v1/stories?q=${encodeURIComponent("weird")}&sort=relevance&limit=50`);
    expect(topic.status).toBe(200);
    if (topic.json.items.length > 0) {
      expect(topic.json.items[0].match.terms).toContain("weird");
      expect(topic.json.items[0].match.fields.some((f: any) => f.field === "topic" || f.field === "headline" || f.field === "source")).toBe(true);
    }
    const none = await req("GET", `/api/v1/stories?q=${encodeURIComponent("cat zzzzzz")}`);
    expect(none.json.items.length).toBe(0);
  });

  it("sorts and explains feed results, supports multi-source beat bundles (PRJ-5986/5988)", async () => {
    const { req } = await setup();
    const q = encodeURIComponent("cat");
    const feed = await req("GET", `/api/v1/feed?q=${q}&sort=recency`);
    expect(feed.status).toBe(200);
    expect(feed.json.sort).toBe("recency");
    expect(feed.json.items.length).toBeGreaterThan(0);
    expect(feed.json.items[0].match.terms).toContain("cat");
    const defaultFeed = await req("GET", `/api/v1/feed?q=${q}`);
    expect(defaultFeed.json.sort).toBe("relevance");
    const plain = await req("GET", `/api/v1/feed`);
    expect(plain.json.sort).toBe("preset");
    const badSort = await req("GET", `/api/v1/feed?sort=nope`);
    expect(badSort.status).toBe(400);

    const multi = await req("GET", `/api/v1/feed?sourceId=${encodeURIComponent("bbc-news,the-guardian")}`);
    expect(multi.status).toBe(200);
    expect(multi.json.items.length).toBeGreaterThan(0);
    for (const it of multi.json.items) {
      expect(it.otherHeadlines.length + 1).toBeGreaterThan(0);
    }
    const searchMulti = await req("GET", `/api/v1/stories?sourceId=${encodeURIComponent("bbc-news,the-guardian")}&limit=50`);
    expect(searchMulti.status).toBe(200);
    expect(searchMulti.json.items.length).toBeGreaterThan(0);
    for (const it of searchMulti.json.items) {
      expect(it.cluster.sourceIds.some((id: string) => id === "bbc-news" || id === "the-guardian")).toBe(true);
    }
  });
});

describe("OPML source bundle export (PRJ-5504)", () => {
  it("serves an OPML 2.0 bundle of enabled feeds, with optional includeDisabled", async () => {
    const { req } = await setup();
    const res = await req("GET", "/api/v1/sources/opml");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/xml");
    expect(res.text).toContain('<opml version="2.0">');
    expect(res.text).toContain("xmlUrl=");
    expect(res.text).toContain("feeds.bbci.co.uk/news/world/rss.xml");
    const enabledCount = SOURCE_REGISTRY_SEED.feeds.filter((f) => f.enabled).length;
    expect((res.text.match(/<outline /g) ?? []).length).toBe(enabledCount);
    const all = await req("GET", "/api/v1/sources/opml?includeDisabled=1");
    expect(all.status).toBe(200);
    expect((all.text.match(/<outline /g) ?? []).length).toBe(SOURCE_REGISTRY_SEED.feeds.length);
    expect(all.text).toContain("un-news-all-rss");
  });
});

describe("API key admin management (PRJ-6108)", () => {
  it("issues scoped expiring keys, lists without secrets, and revokes", async () => {
    const { req, keys } = await setup();
    const denied = await req("POST", "/api/v1/admin/keys", { key: keys.meme, body: { agent: "new-agent", scopes: ["stories:read"] } });
    expect(denied.status).toBe(403);
    const badScope = await req("POST", "/api/v1/admin/keys", { key: keys.admin, body: { agent: "new-agent", scopes: ["superuser"] } });
    expect(badScope.status).toBe(400);
    const issued = await req("POST", "/api/v1/admin/keys", { key: keys.admin, body: { agent: "new-agent", scopes: ["stories:read", "stories:claim"], expiresInDays: 7 } });
    expect(issued.status).toBe(201);
    const newKey: string = issued.json.plaintextKey;
    expect(newKey).toMatch(/^bl_live_/);
    expect(issued.json.key.id).toBeTruthy();
    expect(issued.json.key.expiresAt).toBeTruthy();
    expect(JSON.stringify(issued.json.key)).not.toContain(newKey);
    expect(issued.json.key.hash).toBeUndefined();
    const mine = await req("GET", "/api/v1/claims/mine", { key: newKey });
    expect(mine.status).toBe(200);
    const list = await req("GET", "/api/v1/admin/keys", { key: keys.admin });
    expect(list.status).toBe(200);
    expect(list.text).not.toContain(newKey);
    expect(list.json.items.every((k: any) => k.hash === undefined && k.plaintextKey === undefined)).toBe(true);
    expect(list.json.items.find((k: any) => k.id === issued.json.key.id).active).toBe(true);
    const revoke = await req("DELETE", `/api/v1/admin/keys/${issued.json.key.id}`, { key: keys.admin });
    expect(revoke.status).toBe(200);
    expect(revoke.json.revokedAt).toBeTruthy();
    const after = await req("GET", "/api/v1/claims/mine", { key: newKey });
    expect(after.status).toBe(401);
    const list2 = await req("GET", "/api/v1/admin/keys", { key: keys.admin });
    expect(list2.json.items.find((k: any) => k.id === issued.json.key.id).active).toBe(false);
    expect((await req("DELETE", "/api/v1/admin/keys/key_unknown", { key: keys.admin })).status).toBe(404);
  });
});
