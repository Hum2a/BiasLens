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
  const meme = await makeApiKeyRecord({ agent: "meme-agent", scopes: ["stories:read", "stories:claim", "feedback:write", "handoff:write"], key: "bl_live_meme_ergonomics_secret_01" });
  const admin = await makeApiKeyRecord({ agent: "opencode", scopes: ["admin", "stories:read"], key: "bl_live_admin_ergonomics_secret_02" });
  const keys = { meme: meme.plaintext!, admin: admin.plaintext! };
  const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [meme.record, admin.record] });
  const app = createApp({ store, env: { RATE_LIMIT_DISABLED: "1" }, now, apiKeys: [meme.record, admin.record] });
  const req = async (method: string, p: string, opts: { key?: string; body?: unknown } = {}) => {
    const headers: Record<string, string> = {};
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
      json = null;
    }
    return { status: res.status, json, text, headers: res.headers };
  };
  return { req, keys, pipeline };
}

/** Rough token estimate used for budget checks (OpenAI-style ~4 chars/token for JSON). */
const estTokens = (text: string) => Math.ceil(text.length / 4);

describe("Agent ergonomics budgets and trust fields (PRJ-5424, PRJ-5425)", () => {
  it("keeps compact search results under 2k tokens for 10 stories and includes trust fields", async () => {
    const { req } = await setup();
    const search = await req("GET", "/api/v1/stories?limit=10&mode=compact");
    expect(search.status).toBe(200);
    expect(search.json.items.length).toBeGreaterThan(3);
    expect(estTokens(search.text)).toBeLessThan(2000);
    expect(search.text.length).toBeLessThanOrEqual(8000);
    for (const item of search.json.items) {
      // Trust fields mandatory on every compact story payload (PRJ-5425)
      expect(typeof item.story.id).toBe("string");
      expect(typeof item.story.title).toBe("string");
      expect(typeof item.story.url).toBe("string");
      expect(item.story.url.startsWith("http")).toBe(true);
      expect(typeof item.story.sourceId).toBe("string");
      expect(typeof item.story.sourceName).toBe("string");
      expect("publishedAt" in item.story).toBe(true);
      expect(typeof item.story.fetchedAt).toBe("string");
      expect(item.story.attribution).toBeTruthy();
      expect(item.story.scores).toBeTruthy();
      expect(typeof item.story.scores.biasConfidence).toBe("number");
      expect(item.story.scores.rubricVersion).toBeTruthy();
      // Cluster framing + confidence
      expect(item.cluster.bias).toBeTruthy();
      expect(typeof item.cluster.bias.median).toBe("number");
      expect(typeof item.cluster.confidence).toBe("number");
      expect(Array.isArray(item.cluster.topics)).toBe(true);
    }
  });

  it("keeps compact pick_for_meme under 2,200 tokens and returns claimHint + provenance", async () => {
    const { req } = await setup();
    const pick = await req("POST", "/api/v1/pick", { body: { preset: "meme-hunt", mode: "compact" } });
    expect(pick.status).toBe(200);
    expect(estTokens(pick.text)).toBeLessThan(2200);
    expect(pick.json.brief).toBeTruthy();
    expect(pick.json.brief.provenance).toBeTruthy();
    expect(pick.json.brief.attributionLine).toBeTruthy();
    expect(pick.json.brief.angles.length).toBeGreaterThan(0);
    expect(pick.json.brief.captionDrafts.length).toBeGreaterThan(0);
    expect(pick.json.brief.rights).toBeTruthy();
    expect(pick.json.claimHint.args.id).toBe(pick.json.story.id);
    expect(pick.json.ranking.explanation).toBeTruthy();
    expect(pick.json.ranking.contributions.length).toBeGreaterThan(0);
  });

  it("does not leak full article bodies or member lists into compact mode; full mode is opt-in", async () => {
    const { req } = await setup();
    const compact = await req("GET", "/api/v1/stories?limit=5&mode=compact");
    expect(compact.text).not.toContain("content:full");
    for (const item of compact.json.items) {
      expect(item.story.excerpt === null || item.story.excerpt === undefined || item.story.excerpt.length <= 280).toBe(true);
      expect(item.story.scores.evidence).toBeUndefined();
    }
    const full = await req("GET", "/api/v1/stories?limit=5&mode=full");
    expect(full.status).toBe(200);
    expect(full.json.items.some((it: any) => it.story.scores?.bias?.signals !== undefined)).toBe(true);
  });
});
