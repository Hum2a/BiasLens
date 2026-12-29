import { describe, expect, it } from "vitest";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SOURCE_REGISTRY_SEED, feedSafetyErrors, type SourceRegistry } from "@biaslens/shared";
import { SafeFetcher } from "@biaslens/ingestion";
import { createApp } from "../src/app";
import { makeApiKeyRecord } from "../src/auth";
import { D1Store, type D1Like } from "../src/d1";
import { SourceRegistryCache, resolveActiveSourceRegistry } from "../src/source-registry";
import { MemoryStore, type Store } from "../src/store";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const NOW = new Date("2026-12-29T12:00:00Z");
const BASE = "/api/v1/admin/source-registry";

/** Real SQLite with every migration, and batches that roll back like D1's. */
function sqliteD1() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  const dir = path.join(root, "migrations");
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) db.exec(fs.readFileSync(path.join(dir, f), "utf8"));
  const d1 = {
    prepare(query: string) {
      let params: unknown[] = [];
      const stmt = {
        bind: (...args: unknown[]) => ((params = args), stmt),
        first: async () => db.prepare(query).get(...(params as never[])) ?? null,
        all: async () => ({ results: db.prepare(query).all(...(params as never[])) }),
        run: async () => ({ success: true, meta: { changes: Number(db.prepare(query).run(...(params as never[])).changes) } }),
      };
      return stmt;
    },
    async batch(stmts: { run(): Promise<unknown> }[]) {
      db.exec("BEGIN");
      try {
        const out = [];
        for (const s of stmts) out.push(await s.run());
        db.exec("COMMIT");
        return out;
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
  } as unknown as D1Like;
  return { db, d1 };
}

async function harness(store: Store = new MemoryStore(), fetcher?: SafeFetcher) {
  const admin = await makeApiKeyRecord({ agent: "ops", scopes: ["admin", "stories:read"], key: "bl_live_regadm_registry_test_01" });
  const reader = await makeApiKeyRecord({ agent: "reader", scopes: ["stories:read"], key: "bl_live_regrdr_registry_test_02" });
  const makeApp = () => createApp({ store, env: { RATE_LIMIT_DISABLED: "1" }, now: () => NOW, apiKeys: [admin.record, reader.record], ingestionFetcher: fetcher });
  const app = makeApp();
  const req = async (method: string, p: string, body?: unknown, key: string | null = admin.plaintext!, on = app) => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (key) headers.Authorization = `Bearer ${key}`;
    const res = await on.request(p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, json: (await res.json()) as any };
  };
  return { req, makeApp, readerKey: reader.plaintext! };
}

const publisher = { id: "example-news", name: "Example News", homepage: "https://news.example/", ownership: "Example Ltd", ownershipType: SOURCE_REGISTRY_SEED.publishers[0]!.ownershipType, region: "GB", language: "en", verticals: ["world"], trustTier: 2, attributionText: "Example News" };
const feed = { id: "example-rss", sourceId: "example-news", url: "https://news.example/rss.xml", licenceStatus: SOURCE_REGISTRY_SEED.feeds.find((f) => f.enabled)!.licenceStatus, tosUrl: "https://news.example/terms", tosCheckedAt: "2026-12-29", licenceCheckedAt: "2026-12-29", robotsStatus: "allowed" };
const enabledFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.enabled)!;

for (const [name, makeStore] of [
  ["memory", () => new MemoryStore()],
  ["D1", () => new D1Store(sqliteD1().d1, SOURCE_REGISTRY_SEED)],
] as const) {
  describe(`source registry admin (${name} store)`, () => {
    it("creates, edits and deletes with a revision, diff and audit row for each change", async () => {
      const { req, makeApp } = await harness(makeStore());
      expect((await req("GET", BASE)).json).toMatchObject({ revision: 0, seedDrift: null });
      expect((await req("POST", `${BASE}/publishers`, { ...publisher, changeNote: "New outlet" })).json).toMatchObject({ revision: 1, notes: "New outlet" });
      const created = await req("POST", `${BASE}/feeds`, feed);
      expect(created.status).toBe(201);
      expect(created.json.feed.enabled).toBe(false);
      const enabled = await req("PATCH", `${BASE}/feeds/${feed.id}`, { enabled: true, expectedRevision: 2 });
      expect(enabled.json.diff.feeds.updated).toEqual([{ id: feed.id, fields: ["enabled"] }]);

      // A second app on the same store sees the saved registry.
      const sources = await req("GET", "/api/v1/sources", undefined, null, makeApp());
      expect(sources.json.feeds.find((f: any) => f.id === feed.id).enabled).toBe(true);

      expect((await req("DELETE", `${BASE}/publishers/${publisher.id}`)).json.code).toBe("PUBLISHER_IN_USE");
      expect((await req("DELETE", `${BASE}/feeds/${feed.id}`)).json).toMatchObject({ revision: 4, retentionReview: { required: true, reason: "feed_deleted" } });
      expect((await req("DELETE", `${BASE}/publishers/${publisher.id}`)).json.revision).toBe(5);

      const history = (await req("GET", `${BASE}/history?targetType=feed&targetId=${feed.id}`)).json;
      expect(history.revisions.map((r: any) => r.revision)).toEqual([4, 3, 2]);
      expect(history.totalRevisions).toBe(5);
      expect(history.auditEvents).toHaveLength(3);
      expect(history.revisions[0].registry).toBeUndefined();
      const rev = (await req("GET", `${BASE}/history/3`)).json;
      expect(rev.diff.feeds.updated).toEqual([{ id: feed.id, fields: ["enabled"] }]);
    });

    it("saves nothing for a no-op edit and rejects a stale or duplicate revision", async () => {
      const store = makeStore();
      const { req } = await harness(store);
      await req("POST", `${BASE}/publishers`, publisher);
      expect((await req("PATCH", `${BASE}/publishers/${publisher.id}`, { name: publisher.name })).json).toMatchObject({ changed: false, revision: 1 });
      expect((await req("PATCH", `${BASE}/publishers/${publisher.id}`, { name: "X", expectedRevision: 0 })).status).toBe(409);
      const latest = (await store.getLatestSourceRegistryRevision())!;
      await expect(store.saveSourceRegistryRevision(latest)).rejects.toThrow(/UNIQUE constraint failed: source_registry_revisions/);
    });
  });
}

describe("source registry admin rules", () => {
  it("requires admin before reading the body", async () => {
    const { req, readerKey } = await harness();
    expect((await req("GET", BASE, undefined, null)).status).toBe(401);
    expect((await req("POST", `${BASE}/feeds`, [], readerKey)).status).toBe(403);
    expect((await req("DELETE", `${BASE}/feeds/${enabledFeed.id}`, undefined, readerKey)).status).toBe(403);
  });

  it("refuses to enable feeds without cleared rights, and unknown fields", async () => {
    const { req } = await harness();
    await req("POST", `${BASE}/publishers`, publisher);
    for (const bad of [{ paywall: true }, { licenceStatus: "unknown" }, { robotsStatus: "pending" }, { tosCheckedAt: undefined }, { licenceExpiresAt: "2026-12-01T00:00:00.000Z" }]) {
      expect((await req("POST", `${BASE}/feeds`, { ...feed, enabled: true, ...bad })).json.code).toBe("REGISTRY_VALIDATION_FAILED");
    }
    expect((await req("POST", `${BASE}/feeds`, { ...feed, apiKey: "x" })).status).toBe(400);
    expect((await req("GET", BASE)).json.revision).toBe(1);
  });

  it("never lets an edit send a secret to another host", async () => {
    const at = (over: object) => feedSafetyErrors({ id: "f", kind: "rss", url: "https://news.example/rss", ...over } as never);
    expect(at({})).toEqual([]);
    expect(at({ keyEnv: "GUARDIAN_API_KEY", url: "https://content.guardianapis.com/search" })).toEqual([]);
    for (const bad of [{ keyEnv: "NEON_DATABASE_URL" }, { keyEnv: "GUARDIAN_API_KEY" }, { url: "http://news.example/rss" }, { url: "https://u:p@news.example/rss" }, { url: "https://news.example/rss?api-key=1" }, { kind: "sitemap" }]) {
      expect(at(bad)).toHaveLength(1);
    }
    for (const f of SOURCE_REGISTRY_SEED.feeds.filter((x) => x.enabled)) expect(feedSafetyErrors(f)).toEqual([]);
    const { req } = await harness();
    expect((await req("PATCH", `${BASE}/feeds/${enabledFeed.id}`, { keyEnv: "NEON_DATABASE_URL" })).json.code).toBe("REGISTRY_VALIDATION_FAILED");
  });

  it("stops polling a disabled feed", async () => {
    const urls: string[] = [];
    const fetcher = new SafeFetcher({ perHostMinIntervalMs: 0, retries: 0, fetchImpl: async (url) => (urls.push(String(url)), new Response("", { status: 404 })) });
    const { req } = await harness(new MemoryStore(), fetcher);
    await req("PATCH", `${BASE}/feeds/${enabledFeed.id}`, { enabled: false });
    expect((await req("POST", "/api/v1/admin/ingest", { forceAll: true })).status).toBe(200);
    expect(urls.length).toBeGreaterThan(0);
    expect(urls).not.toContain(enabledFeed.url);
  });
});

describe("D1 registry persistence", () => {
  it("keeps registry tables in step, writes only changed rows, and rolls back conflicts", async () => {
    const { db, d1 } = sqliteD1();
    const store = new D1Store(d1, SOURCE_REGISTRY_SEED);
    const { req } = await harness(store);
    await req("PATCH", `${BASE}/feeds/${enabledFeed.id}`, { cadenceMinutes: 77 });
    const row = () => db.prepare("SELECT cadence_minutes c, updated_at u FROM feeds WHERE id = ?").get(enabledFeed.id) as any;
    expect(row().c).toBe(77);
    const before = Number((db.prepare("SELECT total_changes() n").get() as any).n);
    const latest = (await store.getLatestSourceRegistryRevision())!;
    await store.saveSourceRegistryRevision({ ...latest, revision: 2, savedAt: "2026-12-29T13:00:00.000Z" });
    // Only the revision row (and its indexes) is written when no feed or publisher changed.
    expect(Number((db.prepare("SELECT total_changes() n").get() as any).n) - before).toBe(1);

    const registry: SourceRegistry = { ...latest.registry, feeds: latest.registry.feeds.map((f) => ({ ...f, cadenceMinutes: 5 })) };
    await expect(store.saveSourceRegistryRevision({ ...latest, revision: 2, registry })).rejects.toThrow(/UNIQUE/);
    expect(row().c).toBe(77);
  });

  it("uses the seed only when no revision can exist; other failures reach ingestion", async () => {
    const reader = (fn: () => Promise<any>) => ({ getLatestSourceRegistryRevision: fn });
    const missing = reader(async () => Promise.reject(new Error("D1_ERROR: no such table: source_registry_revisions")));
    const broken = reader(async () => Promise.reject(new Error("D1_ERROR: network")));
    expect(await resolveActiveSourceRegistry(missing, SOURCE_REGISTRY_SEED)).toBe(SOURCE_REGISTRY_SEED);
    await expect(resolveActiveSourceRegistry(broken, SOURCE_REGISTRY_SEED)).rejects.toThrow(/network/);

    let t = 0;
    let reads = 0;
    const edited = { ...SOURCE_REGISTRY_SEED, updatedAt: "2026-12-29T12:00:00.000Z" };
    const ok = reader(async () => (reads++, { registry: edited }));
    const cache = new SourceRegistryCache(SOURCE_REGISTRY_SEED, 1000, () => t);
    await cache.forReaders(ok);
    await cache.forReaders(ok);
    expect(reads).toBe(1);
    t = 2000;
    expect((await cache.forReaders(broken)).updatedAt).toBe(edited.updatedAt);
    await expect(cache.forIngestion(broken)).rejects.toThrow(/network/);
  });
});
