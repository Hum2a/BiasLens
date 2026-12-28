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
  const admin = await makeApiKeyRecord({ agent: "opencode", scopes: ["admin", "stories:read"], key: "bl_live_admin_corrections_secret_01" });
  const reader = await makeApiKeyRecord({ agent: "reader-agent", scopes: ["stories:read"], key: "bl_live_reader_corrections_secret_02" });
  const keys = { admin: admin.plaintext!, reader: reader.plaintext! };
  const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [admin.record, reader.record] });
  const app = createApp({ store, env: { RATE_LIMIT_DISABLED: "1" }, now, apiKeys: [admin.record, reader.record] });
  const req = async (method: string, p: string, o: { key?: string; body?: unknown } = {}) => {
    const headers: Record<string, string> = {};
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
    return { status: res.status, json, text };
  };
  return { req, keys, pipeline };
}

describe("Source corrections and retractions feed (PRJ-5980)", () => {
  it("records corrections/retractions (admin only), computes severity/response time and links both ways", async () => {
    const { req, keys, pipeline } = await setup();
    const cluster = pipeline.clusters.find((c) => c.representativeHeadline.toLowerCase().includes("cat"))!;
    const rep = pipeline.stories.find((s) => s.id === cluster.representativeArticleId)!;
    const body = { sourceId: rep.sourceId, clusterId: cluster.id, type: "correction", severity: "major", correctedHeadline: "Village elects cat as honorary mayor (corrected title)", note: "Corrected job title in headline", publishedAt: "2026-12-28T12:20:00Z", sourceUrl: "https://bbc.co.uk/corrections/1" };

    // auth guards
    expect((await req("POST", "/api/v1/admin/corrections", { body })).status).toBe(401);
    expect((await req("POST", "/api/v1/admin/corrections", { key: keys.reader, body })).status).toBe(403);
    // validation
    const noTarget = await req("POST", "/api/v1/admin/corrections", { key: keys.admin, body: { sourceId: "bbc-news", type: "correction", severity: "minor", note: "x" } });
    expect(noTarget.status).toBe(400);
    const badSeverity = await req("POST", "/api/v1/admin/corrections", { key: keys.admin, body: { ...body, severity: "huge" } });
    expect(badSeverity.status).toBe(400);
    const future = await req("POST", "/api/v1/admin/corrections", { key: keys.admin, body: { ...body, publishedAt: "2026-12-30T00:00:00Z" } });
    expect(future.status).toBe(400);
    const missingCluster = await req("POST", "/api/v1/admin/corrections", { key: keys.admin, body: { ...body, clusterId: "cl_missing" } });
    expect(missingCluster.status).toBe(404);
    const storyMismatch = await req("POST", "/api/v1/admin/corrections", { key: keys.admin, body: { ...body, storyId: pipeline.stories.find((s) => s.clusterId !== cluster.id)!.id } });
    expect(storyMismatch.status).toBe(400);

    const created = await req("POST", "/api/v1/admin/corrections", { key: keys.admin, body });
    expect(created.status).toBe(201);
    expect(created.json.id).toMatch(/^cor_/);
    expect(created.json.type).toBe("correction");
    expect(created.json.severity).toBe("major");
    expect(created.json.originalHeadline).toBe(rep.title);
    expect(created.json.correctedHeadline).toBe(body.correctedHeadline);
    expect(created.json.sourceName).toBeTruthy();
    expect(created.json.createdBy).toBe("opencode");
    expect(created.json.responseTimeMinutes).toBeGreaterThanOrEqual(0);
    expect(created.json.detectedAt).toBe("2026-12-28T12:30:00.000Z");
    expect(created.json.links.cluster).toBe(`/api/v1/stories/${cluster.id}`);
    expect(created.json.links.story).toBe(`/api/v1/stories/${rep.id}`);
    expect(created.json.links.correctionsForCluster).toBe(`/api/v1/corrections?clusterId=${cluster.id}`);
    expect(created.json.links.correctionsForSource).toBe(`/api/v1/corrections?sourceId=${rep.sourceId}`);

    // Correction feed filterable and links back
    const feed = await req("GET", `/api/v1/corrections?clusterId=${cluster.id}`);
    expect(feed.status).toBe(200);
    expect(feed.json.count).toBe(1);
    expect(feed.json.items[0].id).toBe(created.json.id);
    expect(feed.json.filters.clusterId).toBe(cluster.id);
    expect(feed.json.summary).toMatchObject({ corrections: 1, retractions: 0, critical: 0 });
    expect(typeof feed.json.summary.avgResponseTimeMinutes).toBe("number");
    expect((await req("GET", `/api/v1/corrections?sourceId=${rep.sourceId}&type=correction&severity=major`)).json.count).toBe(1);
    expect((await req("GET", `/api/v1/corrections?type=retraction`)).json.count).toBe(0);
    expect((await req("GET", "/api/v1/corrections?since=2026-12-29T00:00:00Z")).json.count).toBe(0);
    expect((await req("GET", "/api/v1/corrections?type=bogus")).status).toBe(400);

    // Cluster dossier links back to the correction; feed item links to the dossier
    const dossier = await req("GET", `/api/v1/stories/${cluster.id}`);
    expect(dossier.status).toBe(200);
    expect(dossier.json.corrections.length).toBe(1);
    expect(dossier.json.corrections[0].id).toBe(created.json.id);
    expect(dossier.json.corrections[0].links.correctionsForCluster).toBe(`/api/v1/corrections?clusterId=${cluster.id}`);

    // River/feed carries correction badge + correction list
    const river = await req("GET", "/api/v1/feed?preset=balanced");
    const item = river.json.items.find((i: any) => i.clusterId === cluster.id);
    expect(item).toBeTruthy();
    expect(item.correctionBadge).toBe("corrected");
    expect(item.corrections[0].id).toBe(created.json.id);

    // Audit event recorded
    const audit = await req("GET", "/api/v1/admin/audit?action=correction.create", { key: keys.admin });
    expect(audit.json.items.length).toBe(1);
    expect(audit.json.items[0].meta.correctionId).toBe(created.json.id);
  });

  it("retractions badge as retracted and filters distinguish types/severity/source", async () => {
    const { req, keys, pipeline } = await setup();
    const cat = pipeline.clusters.find((c) => c.representativeHeadline.toLowerCase().includes("cat"))!;
    const other = pipeline.clusters.find((c) => c.id !== cat.id && c.representativeHeadline.toLowerCase().includes("budget")) ?? pipeline.clusters.find((c) => c.id !== cat.id)!;
    const retraction = await req("POST", "/api/v1/admin/corrections", {
      key: keys.admin,
      body: { sourceId: "bbc-news", clusterId: other.id, type: "retraction", severity: "critical", note: "Headline based on incorrect briefing; withdrawn", sourceUrl: "https://bbc.co.uk/corrections/2" },
    });
    expect(retraction.status).toBe(201);
    expect(retraction.json.type).toBe("retraction");
    expect(retraction.json.correctedHeadline).toBeNull();

    const river = await req("GET", "/api/v1/feed?preset=balanced");
    const item = river.json.items.find((i: any) => i.clusterId === other.id);
    expect(item).toBeTruthy();
    expect(item.correctionBadge).toBe("retracted");
    expect(item.corrections.some((c: any) => c.type === "retraction" && c.severity === "critical")).toBe(true);

    const feed = await req("GET", "/api/v1/corrections");
    expect(feed.json.summary).toMatchObject({ corrections: 0, retractions: 1, critical: 1 });
    expect((await req("GET", "/api/v1/corrections?severity=critical&type=retraction")).json.count).toBe(1);
    expect((await req("GET", "/api/v1/corrections?sourceId=bbc-news")).json.count).toBe(1);
    expect((await req("GET", "/api/v1/corrections?sourceId=the-guardian")).json.count).toBe(0);
  });
});
