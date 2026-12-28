import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { SOURCE_REGISTRY_SEED, type SourceRegistry } from "@biaslens/shared";
import { SafeFetcher } from "@biaslens/ingestion";
import { runIngestion } from "../src/ingest";
import { MemoryStore } from "../src/store";
import { createApp } from "../src/app";
import { makeApiKeyRecord } from "../src/auth";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const fixture = (p: string) => readFileSync(path.join(root, "fixtures", p), "utf8");

function testRegistry(): SourceRegistry {
  const base = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;
  const bad = { ...base, id: "bad-feed", url: "https://bad.example/rss.xml", cadenceMinutes: 30, priority: 3 };
  return {
    ...SOURCE_REGISTRY_SEED,
    feeds: [
      SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!,
      SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "guardian-world-rss")!,
      bad,
    ],
  };
}

function mockResponse(status: number, body: string | null, headers: Record<string, string> = {}) {
  return new Response(body, { status, headers });
}

function fixtureFetcher(opts: { retries?: number } = {}) {
  return new SafeFetcher({
    perHostMinIntervalMs: 0,
    retries: opts.retries ?? 0,
    fetchImpl: async (url) => {
      if (url.endsWith("/robots.txt")) return mockResponse(200, "User-agent: *\nAllow: /\n", { "content-type": "text/plain" });
      if (url === "https://feeds.bbci.co.uk/news/world/rss.xml") return mockResponse(200, fixture("rss/bbc-world.xml"), { "content-type": "application/rss+xml", etag: '"bbc-1"' });
      if (url === "https://www.theguardian.com/world/rss") return mockResponse(200, fixture("rss/guardian-atom.xml"), { "content-type": "application/atom+xml", etag: '"g-1"' });
      if (url === "https://bad.example/rss.xml") return mockResponse(500, "boom");
      return mockResponse(404, "");
    },
  });
}

describe("scheduled ingestion runner (PRJ-6074)", () => {
  it("fetches due feeds, clusters/scores, persists dataset + feed state + run summary", async () => {
    const reg = testRegistry();
    const store = new MemoryStore();
    const now = () => new Date("2026-12-28T12:30:00Z");
    const summary = await runIngestion({ store, registry: reg, env: {}, now, fetcher: fixtureFetcher(), forceAll: true });
    expect(summary.feedsAttempted).toBe(3);
    expect(summary.feedsOk).toBe(2);
    expect(summary.feedsError).toBe(1);
    expect(summary.errors[0].feedId).toBe("bad-feed");
    expect(summary.stories).toBe(15);
    expect(summary.clusters).toBeGreaterThanOrEqual(8);
    expect((await store.listStories()).length).toBe(15);
    expect((await store.listClusters()).length).toBe(summary.clusters);
    const states = await store.getFeedStates();
    expect(states["bbc-news-world-rss"].lastSuccessAt).toBe("2026-12-28T12:30:00.000Z");
    expect(states["bbc-news-world-rss"].etag).toBe('"bbc-1"');
    expect(states["bad-feed"].consecutiveFailures).toBe(1);
    expect(states["bad-feed"].lastErrorAt).toBeTruthy();
    const runs = await store.listIngestionRuns();
    expect(runs.length).toBe(1);
    expect(runs[0].feedsOk).toBe(2);
    // Second run 5 minutes later with forceAll=false: nothing due (cadence 10/10, bad in backoff 30+30)
    const summary2 = await runIngestion({ store, registry: reg, env: {}, now: () => new Date("2026-12-28T12:35:00Z"), fetcher: fixtureFetcher(), forceAll: false });
    expect(summary2.feedsAttempted).toBe(0);
    // Third run 11 minutes later: bbc+guardian due again, bad still in backoff
    const summary3 = await runIngestion({ store, registry: reg, env: {}, now: () => new Date("2026-12-28T12:41:00Z"), fetcher: fixtureFetcher(), forceAll: false });
    expect(summary3.feedsAttempted).toBe(2);
    expect(summary3.feedsOk).toBe(2);
  });

  it("admin ingest endpoint requires admin scope and runs ingestion", async () => {
    const reg = testRegistry();
    const admin = await makeApiKeyRecord({ agent: "opencode", scopes: ["admin", "stories:read"], key: "bl_live_admin_ingest_secret_0001" });
    const reader = await makeApiKeyRecord({ agent: "reader", scopes: ["stories:read"], key: "bl_live_reader_ingest_secret_002" });
    const store = new MemoryStore({ apiKeys: [admin.record, reader.record] });
    const app = createApp({
      store,
      registry: reg,
      env: { RATE_LIMIT_DISABLED: "1" },
      now: () => new Date("2026-12-28T12:30:00Z"),
      apiKeys: [admin.record, reader.record],
      ingestionFetcher: fixtureFetcher(),
    });
    const denied = await app.request("/api/v1/admin/ingest", { method: "POST", headers: { Authorization: `Bearer ${reader.plaintext}`, "Content-Type": "application/json" }, body: "{}" });
    expect(denied.status).toBe(403);
    const ok = await app.request("/api/v1/admin/ingest", { method: "POST", headers: { Authorization: `Bearer ${admin.plaintext}`, "Content-Type": "application/json" }, body: JSON.stringify({ forceAll: true }) });
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as any;
    expect(body.ok).toBe(true);
    expect(body.summary.feedsOk).toBe(2);
    expect(body.summary.stories).toBe(15);
  });
});


