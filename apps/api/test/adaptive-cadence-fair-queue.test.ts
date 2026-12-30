import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { SafeFetcher } from "@biaslens/ingestion";
import { SOURCE_REGISTRY_SEED, type SourceRegistry } from "@biaslens/shared";
import { createSandbox, SANDBOX_NOW_ISO } from "../src/sandbox";
import { runIngestion } from "../src/ingest";
import { MemoryStore } from "../src/store";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const NOW = new Date(SANDBOX_NOW_ISO);
const rssItems = (n: number) =>
  `<?xml version="1.0"?><rss version="2.0"><channel><title>Test</title>${Array.from({ length: n }, (_, i) => `<item><title>Headline ${i}</title><link>https://news.example/${i}</link><guid>g-${i}</guid></item>`).join("")}</channel></rss>`;
function fakeFetcher(rssBody: string) {
  return new SafeFetcher({
    perHostMinIntervalMs: 0,
    retries: 0,
    fetchImpl: async (url) => {
      if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /\n", { status: 200, headers: { "content-type": "text/plain" } });
      return new Response(rssBody, { status: 200, headers: { "content-type": "application/rss+xml" } });
    },
  });
}
const baseFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;

describe("Source health adaptive cadence exposure (PRJ-5507, PRJ-5509)", () => {
  it("exposes effective cadence/band/reason/itemsPerHour and computes nextDueAt from adaptive cadence", async () => {
    const sandbox = await createSandbox({ now: () => NOW });
    const initial = await sandbox.req("GET", "/api/v1/sources/health");
    const bbc = initial.json.feeds.find((f: any) => f.feedId === "bbc-news-world-rss");
    const guardian = initial.json.feeds.find((f: any) => f.feedId === "guardian-world-rss");
    expect(bbc).toBeTruthy();
    expect(guardian).toBeTruthy();
    const bbcBase = bbc.cadenceMinutes as number;
    const guardianBase = guardian.cadenceMinutes as number;

    await sandbox.store.saveFeedResult!("bbc-news-world-rss", {
      feedId: "bbc-news-world-rss",
      sourceId: "bbc-news",
      status: "ok",
      items: [],
      fetchedAt: NOW.toISOString(),
      httpStatus: 200,
      itemsPerHour: 120,
    });
    await sandbox.store.saveFeedResult!("guardian-world-rss", {
      feedId: "guardian-world-rss",
      sourceId: "the-guardian",
      status: "ok",
      items: [],
      fetchedAt: NOW.toISOString(),
      httpStatus: 200,
      itemsPerHour: 1,
    });
    const health = await sandbox.req("GET", "/api/v1/sources/health");
    expect(health.status).toBe(200);
    const bbcAfter = health.json.feeds.find((f: any) => f.feedId === "bbc-news-world-rss");
    expect(bbcAfter).toMatchObject({ cadenceMinutes: bbcBase, effectiveCadenceMinutes: Math.max(5, Math.round(bbcBase * 0.5)), cadenceBand: "high", cadenceReason: "high_velocity_faster", itemsPerHour: 120 });
    expect(Date.parse(bbcAfter.nextDueAt) - NOW.getTime()).toBe(bbcAfter.effectiveCadenceMinutes * 60_000);
    const guardianAfter = health.json.feeds.find((f: any) => f.feedId === "guardian-world-rss");
    expect(guardianAfter).toMatchObject({ cadenceMinutes: guardianBase, effectiveCadenceMinutes: Math.min(240, Math.max(5, Math.round(guardianBase * 2))), cadenceBand: "low", cadenceReason: "low_velocity_slower", itemsPerHour: 1 });
    expect(Date.parse(guardianAfter.nextDueAt) - NOW.getTime()).toBe(guardianAfter.effectiveCadenceMinutes * 60_000);

    // Env policy override can neutralise high-velocity speeding until threshold passes.
    const envSandbox = await createSandbox({ now: () => NOW, env: { FEED_ADAPTIVE_HIGH_ITEMS_PER_HOUR: "200" } });
    await envSandbox.store.saveFeedResult!("bbc-news-world-rss", {
      feedId: "bbc-news-world-rss",
      sourceId: "bbc-news",
      status: "ok",
      items: [],
      fetchedAt: NOW.toISOString(),
      itemsPerHour: 120,
    });
    const envHealth = await envSandbox.req("GET", "/api/v1/sources/health");
    const bbcEnv = envHealth.json.feeds.find((f: any) => f.feedId === "bbc-news-world-rss");
    expect(bbcEnv).toMatchObject({ effectiveCadenceMinutes: Math.min(240, Math.max(5, bbcBase)), cadenceBand: "normal", cadenceReason: "normal_velocity_unchanged", itemsPerHour: 120 });
  });

  it("runIngestion defaults to fair queue + adaptive cadence and honours env kill switches", async () => {
    const registry: SourceRegistry = {
      ...SOURCE_REGISTRY_SEED,
      feeds: [
        { ...baseFeed, id: "a1", sourceId: "bbc-news", cadenceMinutes: 10, priority: 1, url: "https://a.example/1.xml" },
        { ...baseFeed, id: "a2", sourceId: "bbc-news", cadenceMinutes: 10, priority: 1, url: "https://a.example/2.xml" },
        { ...baseFeed, id: "a3", sourceId: "bbc-news", cadenceMinutes: 10, priority: 1, url: "https://a.example/3.xml" },
        { ...baseFeed, id: "b1", sourceId: "the-guardian", cadenceMinutes: 10, priority: 1, url: "https://b.example/1.xml" },
      ],
    };
    const now = new Date("2026-12-28T12:00:00Z");
    const store = new MemoryStore();
    await runIngestion({ store, registry, env: {}, now: () => now, fetcher: fakeFetcher(rssItems(15)), forceAll: true, maxFeeds: 2 });
    const states = await store.getFeedStates();
    // Fair queue with maxFeeds=2 selects one feed per source rather than a1+a2.
    expect(Object.keys(states).sort()).toEqual(["a1", "b1"]);
    expect(states["a1"].itemsPerHour).toBe(90); // 15 items / 10 min * 60
    // Kill switch FEED_FAIR_QUEUE=false restores priority order (a1, a2 selected).
    const legacyStore = new MemoryStore();
    await runIngestion({ store: legacyStore, registry, env: { FEED_FAIR_QUEUE: "false" }, now: () => now, fetcher: fakeFetcher(rssItems(15)), forceAll: true, maxFeeds: 2 });
    expect(Object.keys(await legacyStore.getFeedStates()).sort()).toEqual(["a1", "a2"]);
    // High-velocity adaptive cadence: a1/b1 fetched at 12:00 (+5m due), a2/a3 never fetched are due at 12:04 too.
    const early = await runIngestion({ store, registry, env: {}, now: () => new Date("2026-12-28T12:04:00Z"), fetcher: fakeFetcher(rssItems(15)), forceAll: false, maxFeeds: 2 });
    expect(early.feedsAttempted).toBe(2); // a2, a3 (never-polled); a1/b1 high velocity not due until 12:05
    // Static cadence kill switch: after one successful poll, 15 items don't speed up; not due at +5 min (base 10).
    const singleRegistry: SourceRegistry = { ...registry, feeds: [{ ...baseFeed, id: "only", sourceId: "bbc-news", cadenceMinutes: 10, priority: 1, url: "https://a.example/only.xml" }] };
    const staticStore = new MemoryStore();
    await runIngestion({ store: staticStore, registry: singleRegistry, env: { FEED_ADAPTIVE_CADENCE: "false" }, now: () => now, fetcher: fakeFetcher(rssItems(15)), forceAll: true });
    const staticStates = await staticStore.getFeedStates();
    expect(staticStates["only"].lastSuccessAt).toBe(now.toISOString());
    expect(staticStates["only"].itemsPerHour).toBe(90);
    const staticRun = await runIngestion({ store: staticStore, registry: singleRegistry, env: { FEED_ADAPTIVE_CADENCE: "false" }, now: () => new Date("2026-12-28T12:05:00Z"), fetcher: fakeFetcher(rssItems(15)), forceAll: false });
    expect(staticRun.feedsAttempted).toBe(0);
    // With adaptive cadence enabled, high velocity makes it due at +5 min.
    const adaptiveStore = new MemoryStore();
    await runIngestion({ store: adaptiveStore, registry: singleRegistry, env: {}, now: () => now, fetcher: fakeFetcher(rssItems(15)), forceAll: true });
    const adaptiveRun = await runIngestion({ store: adaptiveStore, registry: singleRegistry, env: {}, now: () => new Date("2026-12-28T12:05:00Z"), fetcher: fakeFetcher(rssItems(15)), forceAll: false });
    expect(adaptiveRun.feedsAttempted).toBe(1);
  });

  it("documents adaptive cadence, fair queue, migration and changelog contract", () => {
    const migration = readFileSync(path.join(root, "migrations/0030_feed_velocity_cadence.sql"), "utf8");
    for (const term of ["PRJ-5507", "ALTER TABLE feeds ADD COLUMN items_per_hour"]) expect(migration).toContain(term);
    const doc = readFileSync(path.join(root, "docs/ops/ADAPTIVE_CADENCE_FAIR_QUEUE.md"), "utf8");
    for (const term of ["PRJ-5507", "PRJ-5509", "adaptive-cadence-v1", "fair-fetch-queue-v2", "resolveAdaptiveCadence", "resolveAdaptiveCadencePolicy", "FEED_ADAPTIVE_CADENCE", "FEED_FAIR_QUEUE", "FEED_MAX_FEEDS_PER_SOURCE", "high_velocity_faster", "low_velocity_slower", "failure_backoff_uses_base_cadence", "orderFairQueue", "fairAcrossSources", "maxPerSource", "skippedByMaxPerSource", "0030_feed_velocity_cadence", "items_per_hour", "effectiveCadenceMinutes", "Known gaps"]) expect(doc).toContain(term);
    const versioning = readFileSync(path.join(root, "docs/api/VERSIONING.md"), "utf8");
    expect(versioning).toContain("0030_feed_velocity_cadence");
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    for (const term of ["PRJ-5507", "PRJ-5509", "adaptive-cadence-v1", "fair-fetch-queue-v1", "orderFairQueue", "ADAPTIVE_CADENCE_FAIR_QUEUE.md", "0030_feed_velocity_cadence"]) expect(changelog).toContain(term);
  });
});
