import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { SOURCE_REGISTRY_SEED, type SourceRegistry } from "@biaslens/shared";
import { SafeFetcher } from "@biaslens/ingestion";
import { runIngestion } from "../src/ingest";
import { MemoryStore } from "../src/store";
import { createApp } from "../src/app";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const fixture = (p: string) => readFileSync(path.join(root, "fixtures", p), "utf8");

function mockResponse(status: number, body: string | null, headers: Record<string, string> = {}) {
  return new Response(body, { status, headers });
}

function registry(): SourceRegistry {
  const bbc = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;
  const bad = { ...bbc, id: "bad-feed", url: "https://bad.example/rss.xml", cadenceMinutes: 30, priority: 3 };
  const disabled = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "cnn-rss")!;
  return { ...SOURCE_REGISTRY_SEED, feeds: [bbc, bad, disabled] };
}

function fetcher() {
  return new SafeFetcher({
    perHostMinIntervalMs: 0,
    retries: 0,
    fetchImpl: async (url) => {
      if (url.endsWith("/robots.txt")) return mockResponse(200, "User-agent: *\nAllow: /\n", { "content-type": "text/plain" });
      if (url === "https://feeds.bbci.co.uk/news/world/rss.xml") return mockResponse(200, fixture("rss/bbc-world.xml"), { "content-type": "application/rss+xml" });
      if (url === "https://bad.example/rss.xml") return mockResponse(500, "boom");
      return mockResponse(404, "");
    },
  });
}

describe("source health dashboard + pipeline metrics (PRJ-6118, PRJ-6119)", () => {
  it("exposes per-feed status/last success/lag/yield and pipeline run stats", async () => {
    const reg = registry();
    const store = new MemoryStore();
    const nowIso = "2026-12-28T12:30:00.000Z";
    await runIngestion({ store, registry: reg, env: {}, now: () => new Date(nowIso), fetcher: fetcher(), forceAll: true });
    const app = createApp({ store, registry: reg, now: () => new Date("2026-12-28T12:35:00.000Z"), env: { RATE_LIMIT_DISABLED: "1" } });

    const sr = await app.request("/api/v1/sources/health");
    expect(sr.status).toBe(200);
    const sh = (await sr.json()) as any;
    expect(sh.counts.enabled).toBe(2);
    expect(sh.counts.ok).toBe(1);
    expect(sh.counts.degraded).toBe(1);
    const bbc = sh.feeds.find((f: any) => f.feedId === "bbc-news-world-rss");
    expect(bbc.status).toBe("ok");
    expect(bbc.lastSuccessAt).toBe(nowIso);
    expect(bbc.lastItems).toBe(8);
    expect(bbc.lagMinutes).toBe(5);
    expect(bbc.nextDueAt).toBeTruthy();
    const bad = sh.feeds.find((f: any) => f.feedId === "bad-feed");
    expect(bad.status).toBe("degraded");
    expect(bad.consecutiveFailures).toBe(1);
    expect(bad.lastErrorAt).toBe(nowIso);
    expect(bad.lastErrorClass).toBe("HTTP_ERROR");
    const disabled = sh.feeds.filter((f: any) => !f.enabled);
    expect(disabled.length).toBeGreaterThan(0);
    expect(disabled.every((f: any) => f.status === "disabled")).toBe(true);

    const pr = await app.request("/api/v1/health/pipeline");
    expect(pr.status).toBe(200);
    const ph = (await pr.json()) as any;
    expect(ph.mode).toBe("cron-direct");
    expect(ph.counts.runs).toBe(1);
    expect(ph.lastRun.feedsOk).toBe(1);
    expect(ph.lastRun.feedsError).toBe(1);
    expect(ph.lastRun.stories).toBe(8);
    expect(ph.lastRun.clusters).toBeGreaterThan(0);
    expect(ph.lastRunAt).toBe(nowIso);
    expect(ph.queue.used).toBe(false);
  });

  it("shows pending before any fetch and stale after cadence window", async () => {
    const reg = registry();
    const store = new MemoryStore();
    const app = createApp({ store, registry: reg, now: () => new Date("2026-12-28T12:30:00Z"), env: { RATE_LIMIT_DISABLED: "1" } });
    const pending = (await (await app.request("/api/v1/sources/health")).json()) as any;
    expect(pending.counts.pending).toBe(2);
    await runIngestion({ store, registry: reg, env: {}, now: () => new Date("2026-12-28T12:30:00Z"), fetcher: fetcher(), forceAll: true });
    const staleApp = createApp({ store, registry: reg, now: () => new Date("2026-12-28T15:00:00Z"), env: { RATE_LIMIT_DISABLED: "1" } });
    const stale = (await (await staleApp.request("/api/v1/sources/health")).json()) as any;
    expect(stale.feeds.find((f: any) => f.feedId === "bbc-news-world-rss").status).toBe("stale");
  });
});
