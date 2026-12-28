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
  const admin = await makeApiKeyRecord({ agent: "opencode", scopes: ["admin", "stories:read"], key: "bl_live_admin_review_secret_0001" });
  const meme = await makeApiKeyRecord({ agent: "meme-agent", scopes: ["stories:read", "stories:claim", "feedback:write"], key: "bl_live_meme_review_secret_0002" });
  const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [admin.record, meme.record] });
  const app = createApp({ store, env: { RATE_LIMIT_DISABLED: "1" }, now, apiKeys: [admin.record, meme.record] });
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
      json = text;
    }
    return { status: res.status, json, text };
  };
  return { req, pipeline, keys: { admin: admin.plaintext!, meme: meme.plaintext! } };
}

describe("human review queue for flagged stories/captions (PRJ-5903)", () => {
  it("lists flagged clusters + unsafe feedback; applies quarantine/takedown/clear with audit metadata", async () => {
    const { req, pipeline, keys } = await setup();
    const explosion = pipeline.clusters.find((c) => c.representativeHeadline.includes("explosion"))!;
    expect(explosion).toBeTruthy();
    const denied = await req("GET", "/api/v1/admin/review", { key: keys.meme });
    expect(denied.status).toBe(403);
    const unauth = await req("GET", "/api/v1/admin/review");
    expect(unauth.status).toBe(401);

    // agent reports unsafe issue -> appears in review feedback
    const report = await req("POST", `/api/v1/stories/${explosion.representativeArticleId}/report`, { key: keys.meme, body: { issue: "unsafe", note: "graphic" } });
    expect(report.status).toBe(200);

    const queue = await req("GET", "/api/v1/admin/review", { key: keys.admin });
    expect(queue.status).toBe(200);
    expect(queue.json.counts.flaggedClusters).toBeGreaterThanOrEqual(1);
    const item = queue.json.flaggedClusters.find((c: any) => c.clusterId === explosion.id);
    expect(item).toBeTruthy();
    expect(item.risk).toBeGreaterThanOrEqual(85);
    expect(item.riskLevel).toBe("blocked");
    expect(item.flags).toContain("graphic_violence");
    expect(queue.json.feedback.length).toBeGreaterThanOrEqual(1);
    expect(queue.json.feedback[0].reasonCode).toBe("unsafe");

    // invalid decisions
    expect((await req("POST", `/api/v1/admin/review/${explosion.id}`, { key: keys.admin, body: { action: "nuke", reason: "bad action" } })).status).toBe(400);
    expect((await req("POST", `/api/v1/admin/review/${explosion.id}`, { key: keys.admin, body: { action: "takedown", reason: "" } })).status).toBe(400);
    expect((await req("POST", `/api/v1/admin/review/cl_missing`, { key: keys.admin, body: { action: "takedown", reason: "unknown" } })).status).toBe(404);

    // quarantine -> hidden from story dossier
    const q = await req("POST", `/api/v1/admin/review/${explosion.id}`, { key: keys.admin, body: { action: "quarantine", reason: "graphic content" } });
    expect(q.status).toBe(200);
    expect(q.json.lifecycle).toBe("quarantined");
    expect(q.json.reviewedBy).toBe("opencode");
    expect((await req("GET", `/api/v1/stories/${explosion.id}`)).status).toBe(404);

    // takedown -> 410 gone
    const t = await req("POST", `/api/v1/admin/review/${explosion.id}`, { key: keys.admin, body: { action: "takedown", reason: "publisher request" } });
    expect(t.json.lifecycle).toBe("takedown");
    expect((await req("GET", `/api/v1/stories/${explosion.id}`)).status).toBe(410);

    // clear -> visible again
    const c = await req("POST", `/api/v1/admin/review/${explosion.id}`, { key: keys.admin, body: { action: "clear", reason: "mistaken flag" } });
    expect(c.json.lifecycle).toBe("developing");
    expect((await req("GET", `/api/v1/stories/${explosion.id}`)).status).toBe(200);

    // review queue still lists flagged by risk even after clear, with current lifecycle
    const queue2 = await req("GET", "/api/v1/admin/review", { key: keys.admin });
    expect(queue2.json.flaggedClusters.find((c2: any) => c2.clusterId === explosion.id).lifecycle).toBe("developing");
    void keys.meme;
  });
});
