import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { SOURCE_REGISTRY_SEED, DEAD_LETTER_VERSION, type SourceRegistry } from "@biaslens/shared";
import { SafeFetcher } from "@biaslens/ingestion";
import { runIngestion } from "../src/ingest";
import { MemoryStore } from "../src/store";
import { createApp } from "../src/app";
import { makeApiKeyRecord } from "../src/auth";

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
function toggleFetcher(state: { healthy: boolean }) {
  return new SafeFetcher({
    perHostMinIntervalMs: 0,
    retries: 0,
    fetchImpl: async (url) => {
      if (url.endsWith("/robots.txt")) return mockResponse(200, "User-agent: *\nAllow: /\n", { "content-type": "text/plain" });
      if (url === "https://feeds.bbci.co.uk/news/world/rss.xml") return mockResponse(200, fixture("rss/bbc-world.xml"), { "content-type": "application/rss+xml" });
      if (url === "https://www.theguardian.com/world/rss") return mockResponse(200, fixture("rss/guardian-atom.xml"), { "content-type": "application/atom+xml" });
      if (url === "https://bad.example/rss.xml") {
        if (state.healthy) return mockResponse(200, fixture("rss/bbc-world.xml"), { "content-type": "application/rss+xml" });
        return mockResponse(500, "boom");
      }
      return mockResponse(404, "");
    },
  });
}

async function setup(fetcherState: { healthy: boolean }) {
  const registry = testRegistry();
  const store = new MemoryStore();
  const admin = await makeApiKeyRecord({ agent: "opencode", scopes: ["admin", "stories:read"], key: "bl_live_adm10_dlq_secret_01" });
  const reader = await makeApiKeyRecord({ agent: "reader", scopes: ["stories:read"], key: "bl_live_rdr10_dlq_secret_02" });
  for (const r of [admin, reader]) await store.saveApiKey(r.record);
  const app = createApp({
    store,
    registry,
    env: { RATE_LIMIT_DISABLED: "1" },
    now: () => NOW,
    apiKeys: [admin.record, reader.record],
    ingestionFetcher: toggleFetcher(fetcherState),
  });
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
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return { status: res.status, json, text };
  };
  return { store, registry, req, keys: { admin: admin.plaintext!, reader: reader.plaintext! } };
}

describe("Ingestion dead-letter queue and replay (PRJ-5604)", () => {
  it("records failed feed fetches, coalesces repeated failures and lists/counts them for admins", async () => {
    expect(DEAD_LETTER_VERSION).toBe("ingest-dlq-v1");
    const { store, registry, req, keys } = await setup({ healthy: false });
    const first = await runIngestion({ store, registry, env: {}, now: () => NOW, fetcher: toggleFetcher({ healthy: false }), forceAll: true });
    expect(first.feedsError).toBe(1);
    expect(first.dlqWritten).toBe(1);
    const pending = await store.listDeadLetters({ status: "pending" });
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ feedId: "bad-feed", sourceId: "bbc-news", kind: "feed_error", errorClass: "HTTP_ERROR", attempts: 1, status: "pending" });
    expect(pending[0].errorMessage).toContain("500");

    const second = await runIngestion({ store, registry, env: {}, now: () => NOW, fetcher: toggleFetcher({ healthy: false }), forceAll: true });
    expect(second.dlqWritten).toBe(1);
    const after = await store.listDeadLetters({ status: "pending" });
    expect(after).toHaveLength(1);
    expect(after[0].attempts).toBe(2);

    expect((await req("GET", "/api/v1/admin/dlq")).status).toBe(401);
    expect((await req("GET", "/api/v1/admin/dlq", { key: keys.reader })).status).toBe(403);
    const list = await req("GET", "/api/v1/admin/dlq?status=pending&feedId=bad-feed", { key: keys.admin });
    expect(list.status).toBe(200);
    expect(list.json.version).toBe(DEAD_LETTER_VERSION);
    expect(list.json.counts).toMatchObject({ total: 1, pending: 1, replayed: 0, discarded: 0 });
    expect(list.json.items[0].feedId).toBe("bad-feed");
    expect(list.json.filters).toMatchObject({ status: "pending", feedId: "bad-feed" });
  });

  it("replays a single failed feed, marks replayed with story counts, handles replay failure and rejects non-pending replay", async () => {
    const state = { healthy: false };
    const { store, registry, req, keys } = await setup(state);
    await runIngestion({ store, registry, env: {}, now: () => NOW, fetcher: toggleFetcher(state), forceAll: true });
    const dlqId = (await store.listDeadLetters({ status: "pending" }))[0].dlqId;

    // Replay while still broken -> remains pending with incremented attempts.
    const stillBad = await req("POST", `/api/v1/admin/dlq/${dlqId}/replay`, { key: keys.admin });
    expect(stillBad.status).toBe(200);
    expect(stillBad.json.replay.ok).toBe(false);
    expect(stillBad.json.record).toMatchObject({ status: "pending", attempts: 3 });
    expect((await req("POST", "/api/v1/admin/dlq/dlq_missing/replay", { key: keys.admin })).status).toBe(404);
    expect((await req("POST", `/api/v1/admin/dlq/${dlqId}/discard`, { key: keys.reader, body: { reason: "nope" } })).status).toBe(403);

    // Repair the feed and replay -> replayed with story count + audit event.
    state.healthy = true;
    const replayed = await req("POST", `/api/v1/admin/dlq/${dlqId}/replay`, { key: keys.admin });
    expect(replayed.status).toBe(200);
    expect(replayed.json.replay.ok).toBe(true);
    expect(replayed.json.replay.stories).toBeGreaterThan(0);
    expect(replayed.json.record).toMatchObject({ status: "replayed", dlqId });
    expect(replayed.json.record.replayedAt).toBe(NOW.toISOString());
    expect(replayed.json.record.replayedRunId).toBeTruthy();
    const audit = await req("GET", "/api/v1/admin/audit?action=dlq.replay", { key: keys.admin });
    expect(audit.json.items.some((e: any) => e.targetId === dlqId && e.actor === "opencode")).toBe(true);
    // Replaying an already replayed record is rejected; list status filter works.
    const again = await req("POST", `/api/v1/admin/dlq/${dlqId}/replay`, { key: keys.admin });
    expect(again.status).toBe(409);
    expect(again.json.code).toBe("DLQ_NOT_PENDING");
    const replayedList = await req("GET", "/api/v1/admin/dlq?status=replayed", { key: keys.admin });
    expect(replayedList.json.items.some((r: any) => r.dlqId === dlqId)).toBe(true);
  });

  it("discards pending records with a reason, records audit and documents the DLQ workflow", async () => {
    const state = { healthy: false };
    const { store, registry, req, keys } = await setup(state);
    await runIngestion({ store, registry, env: {}, now: () => NOW, fetcher: toggleFetcher(state), forceAll: true });
    const dlqId = (await store.listDeadLetters({ status: "pending" }))[0].dlqId;
    const noReason = await req("POST", `/api/v1/admin/dlq/${dlqId}/discard`, { key: keys.admin, body: { reason: "x" } });
    expect(noReason.status).toBe(400);
    const discarded = await req("POST", `/api/v1/admin/dlq/${dlqId}/discard`, { key: keys.admin, body: { reason: "feed permanently retired" } });
    expect(discarded.status).toBe(200);
    expect(discarded.json.record).toMatchObject({ status: "discarded", dlqId });
    expect(discarded.json.record.discardedAt).toBe(NOW.toISOString());
    const audit = await req("GET", "/api/v1/admin/audit?action=dlq.discard", { key: keys.admin });
    expect(audit.json.items.some((e: any) => e.targetId === dlqId && e.meta?.reason === "feed permanently retired")).toBe(true);
    expect((await req("POST", `/api/v1/admin/dlq/${dlqId}/replay`, { key: keys.admin })).status).toBe(409);

    const doc = readFileSync(path.join(root, "docs/ops/DEAD_LETTER_QUEUE.md"), "utf8");
    for (const term of ["PRJ-5604", "ingest-dlq-v1", "ingest_dlq", "0025_ingest_dlq.sql", "GET /api/v1/admin/dlq", "POST /api/v1/admin/dlq/:dlqId/replay", "POST /api/v1/admin/dlq/:dlqId/discard", "DLQ_NOT_PENDING", "dlq.replay", "dlq.discard", "attempts"]) expect(doc).toContain(term);
    const versioning = readFileSync(path.join(root, "docs/api/VERSIONING.md"), "utf8");
    expect(versioning).toContain("0025_ingest_dlq");
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    expect(changelog).toContain("PRJ-5604");
  });
});
