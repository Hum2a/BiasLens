import { createRequire } from "node:module";
import { readFileSync, readdirSync } from "node:fs";
import { SOURCE_REGISTRY_SEED } from "@biaslens/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { D1Store } from "../src/d1";
import { answerFromEdge, type EdgeStore } from "../src/edge-cache";
import { createSandbox } from "../src/sandbox";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
const FULL_TABLE = /^SELECT .* FROM (articles WHERE id IN \(SELECT article_id|story_clusters WHERE last_seen_at|cluster_articles WHERE cluster_id IN \(SELECT id)/;
const FEED = "https://biaslens.test/api/v1/feed?limit=5";

function fakeEdge() {
  const kept = new Map<string, { body: string; headers: [string, string][] }>();
  const store: EdgeStore = {
    match: async (key) => { const e = kept.get(key); return e && new Response(e.body, { headers: e.headers }); },
    put: async (key, res) => { kept.set(key, { body: await res.text(), headers: [...res.headers] }); },
  };
  return { kept, store };
}

/** The Worker with a database, a data-centre cache and a clock. `instance()` starts a new Worker with empty memory. */
async function setup() {
  const db = new DatabaseSync(":memory:");
  const dir = new URL("../../../migrations/", import.meta.url);
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) db.exec(readFileSync(new URL(f, dir), "utf8"));
  const state = { down: false, scans: 0, queries: 0 };
  const run = (sql: string) => {
    if (state.down) throw new Error("D1_ERROR: daily limit reached");
    state.queries++;
    if (FULL_TABLE.test(sql)) state.scans++;
    return db.prepare(sql);
  };
  const prepare = (sql: string) => {
    let params: any[] = [];
    const stmt = {
      reads: /^\s*SELECT/i.test(sql), // D1 batches return the rows of a SELECT.
      bind: (...a: any[]) => ((params = a), stmt),
      first: async () => run(sql).get(...params) ?? null,
      all: async () => ({ results: run(sql).all(...params), meta: {} }),
      run: async () => ({ success: true, meta: { changes: Number(run(sql).run(...params).changes) } }),
    };
    return stmt;
  };
  const DB = { prepare, batch: async (list: any[]) => { const out = []; for (const s of list) out.push(await (s.reads ? s.all() : s.run())); return out; } } as any;
  const writer = new D1Store(DB, SOURCE_REGISTRY_SEED);
  const sample = await createSandbox();
  await writer.upsertStoriesAndClusters(await sample.store.listStories(), await sample.store.listClusters());
  state.scans = 0;
  const edge = fakeEdge();
  vi.stubGlobal("caches", { default: edge.store });
  const instance = async () => {
    vi.resetModules();
    const worker = (await import("../src/index")).default;
    return async (url = FEED, headers: Record<string, string> = {}) => {
      const work: Promise<unknown>[] = [];
      const res = await worker.fetch(new Request(url, { headers }), { DB, WEEKLY_DIGEST_ENABLED: "false" } as any, { waitUntil: (p: Promise<unknown>) => work.push(p) });
      const text = await res.text();
      await Promise.all(work);
      return { status: res.status, text, cache: res.headers.get("x-biaslens-cache"), headers: res.headers };
    };
  };
  return { state, instance, writer, edge };
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("edge cache (PRJ-6142)", () => {
  it("lets a new Worker instance use rows another instance loaded, until something changes", async () => {
    const { state, instance, writer } = await setup();
    await (await instance())();
    expect(state.scans).toBe(3);
    const second = await instance();
    expect((await second("https://biaslens.test/api/v1/feed?limit=4")).status).toBe(200);
    expect(state.scans).toBe(3);
    await writer.setClusterLifecycle((await writer.listClusters())[0].id, "archived" as any);
    state.scans = 0;
    await second("https://biaslens.test/api/v1/feed?limit=3");
    expect(state.scans).toBe(3);
  });

  it("answers a burst of readers without touching the database", async () => {
    const { state, instance } = await setup();
    const first = await (await instance())();
    state.queries = 0;
    const get = await instance();
    const burst = await Promise.all(Array.from({ length: 500 }, () => get()));
    expect(burst.every((r) => r.status === 200 && r.cache === "hit" && r.text === first.text)).toBe(true);
    expect(state.queries).toBe(0);
    expect(burst[0].headers.get("cache-control")).toBe(first.headers.get("cache-control"));
    expect(new Set(burst.map((r) => r.headers.get("x-request-id"))).size).toBe(500);
    expect((await get(FEED, { "if-none-match": first.headers.get("etag")! })).status).toBe(304);
  });

  it("answers from a slightly old copy at once and refreshes it a single time", async () => {
    const { store } = fakeEdge();
    let now = 0;
    let made = 0;
    const work: Promise<unknown>[] = [];
    const ask = async () => (await answerFromEdge(new Request("https://biaslens.test/swr"), store, async () => new Response(String(++made), { headers: { "cache-control": "public, max-age=30, stale-while-revalidate=60" } }), (p) => work.push(p), () => now)).text();
    expect(await ask()).toBe("1");
    await Promise.all(work);
    now = 45_000;
    expect(await Promise.all([ask(), ask(), ask()])).toEqual(["1", "1", "1"]);
    await Promise.all(work);
    expect(made).toBe(2);
    expect(await ask()).toBe("2");
    // Past both limits, the reader waits for a new answer.
    now += 90_000;
    expect(await ask()).toBe("3");
  });

  it("serves the last edition when the database is unavailable, and recovers", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-30T12:00:00Z") });
    const { state, instance } = await setup();
    const good = await (await instance())();
    vi.setSystemTime(new Date("2026-12-30T14:00:00Z"));
    state.down = true;
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const get = await instance();
    const old = await get();
    expect(old).toMatchObject({ status: 200, cache: "last-edition", text: good.text });
    expect(old.headers.get("cache-control")).toBe("no-store");
    // A page nobody has opened has no copy to fall back on.
    expect((await get("https://biaslens.test/api/v1/feed?limit=2")).status).toBeGreaterThanOrEqual(500);
    state.down = false;
    expect(await get()).toMatchObject({ status: 200, cache: null });
  });

  it("never stores or reuses anything private", async () => {
    const { kept, store } = fakeEdge();
    let calls = 0;
    const ask = async (init: RequestInit, headers: Record<string, string>, status = 200) => {
      const work: Promise<unknown>[] = [];
      const res = await answerFromEdge(new Request("https://biaslens.test/x", init), store, async () => (calls++, new Response("body", { status, headers })), (p) => work.push(p));
      await Promise.all(work);
      return res;
    };
    const open = { "cache-control": "public, max-age=30" };
    await ask({ headers: { authorization: "Bearer k" } }, open);
    await ask({ headers: { cookie: "a=b" } }, open);
    await ask({ method: "POST" }, open);
    await ask({}, { "cache-control": "no-store" });
    await ask({}, { "cache-control": "private, max-age=30" });
    await ask({}, {});
    await ask({}, { ...open, "set-cookie": "a=b" });
    await ask({}, open, 404);
    expect(kept.size).toBe(0);
    // Each origin gets its own copy, because the CORS headers differ.
    await ask({ headers: { origin: "https://a.test" } }, open);
    calls = 0;
    await ask({ headers: { origin: "https://b.test" } }, open);
    expect(calls).toBe(1);
    await ask({ headers: { authorization: "Bearer k", origin: "https://b.test" } }, open);
    expect(calls).toBe(2);
  });

  it("still works when the cache itself fails", async () => {
    const broken: EdgeStore = { match: async () => { throw new Error("cache down"); }, put: async () => { throw new Error("cache down"); } };
    const res = await answerFromEdge(new Request(FEED), broken, async () => new Response("ok", { headers: { "cache-control": "public, max-age=30" } }), (p) => void p);
    expect(await res.text()).toBe("ok");
  });
});
