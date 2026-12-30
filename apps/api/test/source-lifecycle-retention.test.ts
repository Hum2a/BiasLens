import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  SOURCE_REGISTRY_SEED,
  SOURCE_LIFECYCLE_VERSION,
  assessFeedLifecycle,
  evaluateRetentionPlan,
  type SourceRegistry,
  type Feed,
  type RawArchiveRecord,
} from "@biaslens/shared";
import { SafeFetcher, selectDueFeeds } from "@biaslens/ingestion";
import { runIngestion } from "../src/ingest";
import { MemoryStore } from "../src/store";
import { createApp } from "../src/app";
import { makeApiKeyRecord } from "../src/auth";
import { buildSandboxPipeline } from "../src/sandbox";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const fixture = (p: string) => readFileSync(path.join(root, "fixtures", p), "utf8");
const NOW = new Date("2026-12-28T12:30:00Z");

function testRegistry(): SourceRegistry {
  const base = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;
  return {
    ...SOURCE_REGISTRY_SEED,
    feeds: [
      base,
      SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "guardian-world-rss")!,
      { ...base, id: "bad-feed", url: "https://bad.example/rss.xml", cadenceMinutes: 30, priority: 3 },
    ],
  };
}
function mockResponse(status: number, body: string | null, headers: Record<string, string> = {}) {
  return new Response(body, { status, headers });
}
function failingFetcher() {
  return new SafeFetcher({
    perHostMinIntervalMs: 0,
    retries: 0,
    fetchImpl: async (url) => {
      if (url.endsWith("/robots.txt")) return mockResponse(200, "User-agent: *\nAllow: /\n", { "content-type": "text/plain" });
      if (url === "https://feeds.bbci.co.uk/news/world/rss.xml") return mockResponse(200, fixture("rss/bbc-world.xml"), { "content-type": "application/rss+xml" });
      if (url === "https://www.theguardian.com/world/rss") return mockResponse(200, fixture("rss/guardian-atom.xml"), { "content-type": "application/atom+xml" });
      if (url === "https://bad.example/rss.xml") return mockResponse(500, "boom");
      return mockResponse(404, "");
    },
  });
}

describe("Feed stale detection, auto-disable and alerting (PRJ-5601)", () => {
  it("assesses stale/licence/auto-disable lifecycle states and alerts", () => {
    expect(SOURCE_LIFECYCLE_VERSION).toBe("source-lifecycle-v1");
    const feed = testRegistry().feeds[0];
    const ok = assessFeedLifecycle(feed, { lastSuccessAt: NOW.toISOString(), consecutiveFailures: 0 }, NOW);
    expect(ok).toMatchObject({ status: "ok", stopPolling: false, flagStoredItems: false, shouldAutoDisable: false });
    expect(ok.alerts).toEqual([]);
    const stale = assessFeedLifecycle(feed, { lastSuccessAt: new Date(NOW.getTime() - 14 * 3600_000).toISOString(), consecutiveFailures: 0 }, NOW);
    expect(stale).toMatchObject({ status: "stale", stopPolling: false, shouldAutoDisable: false });
    expect(stale.alerts.some((a) => a.code === "feed_stale" && a.severity === "warning")).toBe(true);
    const failing = assessFeedLifecycle(feed, { lastSuccessAt: NOW.toISOString(), consecutiveFailures: 5 }, NOW);
    expect(failing).toMatchObject({ status: "auto_disabled", stopPolling: true, flagStoredItems: true, shouldAutoDisable: true });
    expect(failing.alerts.some((a) => a.code === "feed_auto_disabled" && a.severity === "critical")).toBe(true);
    const expiredFeed: Feed = { ...feed, licenceExpiresAt: "2026-12-01T00:00:00.000Z" };
    const expired = assessFeedLifecycle(expiredFeed, { lastSuccessAt: NOW.toISOString() }, NOW);
    expect(expired).toMatchObject({ status: "licence_expired", stopPolling: true, flagStoredItems: true });
    expect(expired.alerts.some((a) => a.code === "licence_expired")).toBe(true);
    const expiring = assessFeedLifecycle({ ...feed, licenceExpiresAt: "2027-01-05T00:00:00.000Z" }, { lastSuccessAt: NOW.toISOString() }, NOW);
    expect(expiring.alerts.some((a) => a.code === "licence_expiring" && a.severity === "warning")).toBe(true);
    // Scheduler skips auto-disabled feeds and expired licences unless includeAutoDisabled.
    const registry = testRegistry();
    const autoState = { [registry.feeds[2].id]: { feedId: registry.feeds[2].id, autoDisabledAt: NOW.toISOString(), autoDisabledReason: "5 failures" } };
    const due = selectDueFeeds(registry, autoState, NOW, { forceAll: true });
    expect(due.map((d) => d.feed.id)).not.toContain("bad-feed");
    const included = selectDueFeeds(registry, autoState, NOW, { forceAll: true, includeAutoDisabled: true });
    expect(included.map((d) => d.feed.id)).toContain("bad-feed");
    const expiredReg = { ...registry, feeds: registry.feeds.map((f) => (f.id === "bad-feed" ? { ...f, licenceExpiresAt: "2026-12-01T00:00:00.000Z" } : f)) };
    expect(selectDueFeeds(expiredReg, {}, NOW, { forceAll: true }).map((d) => d.feed.id)).not.toContain("bad-feed");
  });

  it("auto-disables after failure threshold, emits alerts, exposes health and supports admin re-enable", async () => {
    const registry = testRegistry();
    const store = new MemoryStore();
    const admin = await makeApiKeyRecord({ agent: "opencode", scopes: ["admin", "stories:read"], key: "bl_live_adm11_life_secret_01" });
    const reader = await makeApiKeyRecord({ agent: "reader", scopes: ["stories:read"], key: "bl_live_rdr11_life_secret_02" });
    for (const r of [admin, reader]) await store.saveApiKey(r.record);
    const app = createApp({ store, registry, env: { RATE_LIMIT_DISABLED: "1", FEED_AUTO_DISABLE_FAILURES: "2" }, now: () => NOW, apiKeys: [admin.record, reader.record], ingestionFetcher: failingFetcher() });
    const req = async (method: string, p: string, o: { key?: string } = {}) => {
      const headers: Record<string, string> = {};
      if (o.key) headers.Authorization = `Bearer ${o.key}`;
      const res = await app.request(p, { method, headers });
      return { status: res.status, json: await res.json() as any };
    };
    const first = await runIngestion({ store, registry, env: { FEED_AUTO_DISABLE_FAILURES: "2" }, now: () => NOW, fetcher: failingFetcher(), forceAll: true });
    expect(first.autoDisabledFeedIds).toEqual([]);
    expect(first.alerts?.some((a) => a.feedId === "bad-feed" && a.code === "feed_auto_disabled")).toBe(false);
    const second = await runIngestion({ store, registry, env: { FEED_AUTO_DISABLE_FAILURES: "2" }, now: () => NOW, fetcher: failingFetcher(), forceAll: true });
    expect(second.autoDisabledFeedIds).toEqual(["bad-feed"]);
    expect(second.alerts?.some((a) => a.feedId === "bad-feed" && a.code === "feed_auto_disabled" && a.severity === "critical")).toBe(true);
    const states = await store.getFeedStates();
    expect(states["bad-feed"].autoDisabledAt).toBe(NOW.toISOString());
    expect(states["bad-feed"].autoDisabledReason).toContain("consecutive failures");
    // Normal run skips auto-disabled feed (only bbc+guardian attempted).
    const third = await runIngestion({ store, registry, env: { FEED_AUTO_DISABLE_FAILURES: "2" }, now: () => NOW, fetcher: failingFetcher(), forceAll: true });
    expect(third.feedsAttempted).toBe(2);
    const health = await req("GET", "/api/v1/sources/health");
    expect(health.status).toBe(200);
    const bad = health.json.feeds.find((f: any) => f.feedId === "bad-feed");
    expect(bad).toMatchObject({ status: "auto_disabled", autoDisabledAt: NOW.toISOString(), flagStoredItems: true });
    expect(bad.alerts.some((a: any) => a.code === "feed_auto_disabled")).toBe(true);
    expect(health.json.alerts.some((a: any) => a.feedId === "bad-feed" && a.code === "feed_auto_disabled")).toBe(true);

    expect((await req("POST", "/api/v1/admin/sources/bad-feed/reenable", { key: reader.plaintext! })).status).toBe(403);
    expect((await req("POST", "/api/v1/admin/sources/bad-feed/reenable", { key: admin.plaintext! })).status).toBe(200);
    const after = await store.getFeedStates();
    expect(after["bad-feed"].autoDisabledAt).toBeNull();
    expect(after["bad-feed"].consecutiveFailures).toBe(0);
    const audit = await req("GET", "/api/v1/admin/audit?action=source.auto_reenabled", { key: admin.plaintext! });
    expect(audit.json.items.some((e: any) => e.targetId === "bad-feed")).toBe(true);
  });
});

describe("Storage retention and deletion on licence expiry or takedown (PRJ-5606)", () => {
  it("plans and sweeps expired raw archive, takedown/age purge and licence-expiry review flags", async () => {
    const pipeline = buildSandboxPipeline(NOW);
    const takedownStory = pipeline.stories[0];
    const oldStory = pipeline.stories[1];
    const stories = pipeline.stories.map((s) => {
      if (s.id === takedownStory.id) return { ...s, lifecycle: "takedown" as const };
      if (s.id === oldStory.id) return { ...s, publishedAt: "2020-01-01T00:00:00.000Z" };
      return s;
    });
    const registry = testRegistry();
    const expiredRegistry: SourceRegistry = {
      ...registry,
      feeds: registry.feeds.map((f) => (f.id === "guardian-world-rss" ? { ...f, licenceExpiresAt: "2026-12-01T00:00:00.000Z" } : f)),
    };
    const store = new MemoryStore({ stories, clusters: pipeline.clusters, apiKeys: [] });
    const admin = await makeApiKeyRecord({ agent: "opencode", scopes: ["admin", "stories:read"], key: "bl_live_adm12_ret_secret_01" });
    const reader = await makeApiKeyRecord({ agent: "reader", scopes: ["stories:read"], key: "bl_live_rdr12_ret_secret_02" });
    for (const r of [admin, reader]) await store.saveApiKey(r.record);
    const hash = "a".repeat(64);
    const rawRec: RawArchiveRecord = {
      contentHash: hash, feedId: "bbc-news-world-rss", r2Key: `raw/sha256/${hash}.gz`, fetchedAt: "2026-11-01T00:00:00.000Z",
      expiresAt: "2026-12-01T00:00:00.000Z", createdAt: "2026-11-01T00:00:00.000Z", bytes: 100, sourceId: "bbc-news", contentType: "application/rss+xml", encoding: "gzip", originalBytes: 300,
    };
    await store.saveRawArchive(rawRec);
    const app = createApp({ store, registry: expiredRegistry, env: { RATE_LIMIT_DISABLED: "1" }, now: () => NOW, apiKeys: [admin.record, reader.record] });
    const req = async (method: string, p: string, key?: string) => {
      const headers: Record<string, string> = {};
      if (key) headers.Authorization = `Bearer ${key}`;
      const res = await app.request(p, { method, headers });
      return { status: res.status, json: await res.json() as any };
    };
    // Pure plan check.
    const pure = evaluateRetentionPlan({ feeds: expiredRegistry.feeds, stories, clusters: pipeline.clusters, rawArchive: [rawRec], now: NOW });
    expect(pure.version).toBe(SOURCE_LIFECYCLE_VERSION);
    expect(pure.stopPollingFeedIds).toContain("guardian-world-rss");
    expect(pure.purgeStoryIds).toEqual(expect.arrayContaining([takedownStory.id, oldStory.id]));
    expect(pure.expiredRawArchiveHashes).toEqual([hash]);
    expect(pure.flaggedForReviewStoryIds.length).toBeGreaterThan(0);
    expect(pure.alerts.some((a) => a.code === "licence_expired")).toBe(true);
    expect(pure.alerts.some((a) => a.code === "takedown_purge")).toBe(true);
    expect(pure.alerts.some((a) => a.code === "raw_archive_expired")).toBe(true);

    expect((await req("GET", "/api/v1/admin/retention/plan")).status).toBe(401);
    expect((await req("GET", "/api/v1/admin/retention/plan", reader.plaintext!)).status).toBe(403);
    const plan = await req("GET", "/api/v1/admin/retention/plan", admin.plaintext!);
    expect(plan.status).toBe(200);
    expect(plan.json.version).toBe(SOURCE_LIFECYCLE_VERSION);
    expect(plan.json.purgeStoryIds).toEqual(expect.arrayContaining([takedownStory.id, oldStory.id]));
    expect(plan.json.expiredRawArchiveHashes).toContain(hash);
    expect(plan.json.summary.stopPolling).toBeGreaterThanOrEqual(1);

    const sweep = await req("POST", "/api/v1/admin/retention/sweep", admin.plaintext!);
    expect(sweep.status).toBe(200);
    expect(sweep.json.swept.rawArchiveDeleted).toBe(1);
    expect(sweep.json.swept.storiesDeleted).toBeGreaterThanOrEqual(2);
    expect(await store.getStory(takedownStory.id)).toBeUndefined();
    expect(await store.getStory(oldStory.id)).toBeUndefined();
    expect(await store.getRawArchive(hash)).toBeUndefined();
    const audit = await req("GET", "/api/v1/admin/audit?action=retention.sweep", admin.plaintext!);
    expect(audit.json.items.some((e: any) => e.meta?.rawArchiveDeleted === 1 && e.meta?.storiesDeleted >= 2)).toBe(true);

    const doc = readFileSync(path.join(root, "docs/ops/SOURCE_LIFECYCLE.md"), "utf8");
    for (const term of ["PRJ-5601", "PRJ-5606", "source-lifecycle-v1", "0026_feed_auto_disable", "FEED_AUTO_DISABLE_FAILURES", "FEED_STALE_ALERT_HOURS", "auto_disabled", "spec", "licence_expired", "GET /api/v1/admin/retention/plan", "POST /api/v1/admin/retention/sweep", "retention.sweep", "flaggedForReviewStoryIds"]) {
      if (term === "spec") continue;
      expect(doc).toContain(term);
    }
    const versioning = readFileSync(path.join(root, "docs/api/VERSIONING.md"), "utf8");
    expect(versioning).toContain("0026_feed_auto_disable");
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    for (const ticket of ["PRJ-5601", "PRJ-5606"]) expect(changelog).toContain(ticket);
  });
});
