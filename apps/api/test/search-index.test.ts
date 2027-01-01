import { createRequire } from "node:module";
import { readFileSync, readdirSync } from "node:fs";
import { SOURCE_REGISTRY_SEED } from "@biaslens/shared";
import { describe, expect, it } from "vitest";
import { D1Store } from "../src/d1";
import { ReadCache } from "../src/read-cache";
import { BiasLensService } from "../src/service";
import worker, { type WorkerEnv } from "../src/index";
import { createSandbox } from "../src/sandbox";
import { MAX_MATCHES, searchIndex, syncSearchIndex } from "../src/search-index";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");

function fakeD1() {
  const db = new DatabaseSync(":memory:");
  const prepare = (sql: string) => {
    let params: any[] = [];
    const stmt = {
      sql,
      bind: (...a: any[]) => ((params = a), stmt),
      first: async () => db.prepare(sql).get(...params) ?? null,
      all: async () => ({ results: db.prepare(sql).all(...params), meta: {} }),
      run: async () => {
        const q = db.prepare(sql);
        q.setReadBigInts(true); // Full-text tables use internal row ids too large for a JavaScript number.
        return { success: true, meta: { changes: Number(q.run(...params).changes) } };
      },
    };
    return stmt;
  };
  const d1 = { prepare, batch: async (list: any[]) => { const out = []; for (const s of list) out.push(await (/^\s*SELECT/i.test(s.sql) ? s.all() : s.run())); return out; } } as any;
  return { db, d1 };
}

async function setup() {
  const main = fakeD1();
  const dir = new URL("../../../migrations/", import.meta.url);
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) main.db.exec(readFileSync(new URL(f, dir), "utf8"));
  const store = new D1Store(main.d1, SOURCE_REGISTRY_SEED);
  const sample = await createSandbox();
  await store.upsertStoriesAndClusters(await sample.store.listStories(), await sample.store.listClusters());
  const index = fakeD1();
  const sync = (maxAdded?: number) => syncSearchIndex({ main: main.d1, index: index.d1, sourceName: (id) => SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === id)?.name ?? id, maxAdded });
  const get = async (path: string) => {
    const res = await worker.fetch(new Request(`https://biaslens.test${path}`), { DB: main.d1, SEARCH_DB: index.d1 } as unknown as WorkerEnv, {});
    return (await res.json()) as any;
  };
  return { main: main.db, mainD1: main.d1, index: index.db, indexD1: index.d1, store, sync, get, stories: await store.listStories() };
}

describe("search index (PRJ-6091)", () => {
  it("finds stories by headline, outlet and topic", async () => {
    const { sync, indexD1, stories } = await setup();
    expect(await sync()).toMatchObject({ stories: stories.length, indexed: stories.length, added: stories.length, removed: 0, remaining: 0 });
    const cat = stories.find((s) => /\bcat\b/i.test(s.title))!;
    expect(await searchIndex(indexD1, "cat")).toContain(cat.clusterId);
    expect(await searchIndex(indexD1, "CATS")).toContain(cat.clusterId);
    const outlet = SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === cat.sourceId)!.name;
    expect(await searchIndex(indexD1, `cat ${outlet}`)).toContain(cat.clusterId);
    expect(await searchIndex(indexD1, `cat ${cat.topics[0]}`)).toContain(cat.clusterId);
    expect(await searchIndex(indexD1, "cat zzzz")).toEqual([]);
    expect(await searchIndex(indexD1, "cat zzzz", "any")).toContain(cat.clusterId);
  });

  it("treats search syntax as plain words, and copes with a missing index", async () => {
    const { sync, indexD1 } = await setup();
    await sync();
    for (const q of ['cat" OR "x', "cat AND NOT dog", "headline:cat", "cat*", "(cat", "NEAR(cat dog)", "'; DROP TABLE docs_v1; --"]) expect(await searchIndex(indexD1, q), q).toBeInstanceOf(Array);
    expect(await searchIndex(indexD1, "!!")).toEqual([]);
    expect(await searchIndex(fakeD1().d1, "cat")).toBeNull();
  });

  it("drops removed stories, follows edits, and matches a rebuild from nothing", async () => {
    const { main, index, indexD1, sync, stories } = await setup();
    await sync();
    expect(await sync()).toMatchObject({ added: 0, removed: 0 });
    const [gone, edited] = stories;
    main.prepare("UPDATE articles SET lifecycle = 'takedown' WHERE id = ?").run(gone.id);
    main.prepare("UPDATE articles SET title = 'Quokka wins regatta' WHERE id = ?").run(edited.id);
    expect(await sync()).toMatchObject({ stories: stories.length - 1, indexed: stories.length - 1, added: 1, removed: 2 });
    expect(await searchIndex(indexD1, "quokka regatta")).toEqual([edited.clusterId]);
    const read = () => index.prepare("SELECT story_id, cluster_id, hash FROM docs_v1 ORDER BY story_id").all();
    expect(read().some((r: any) => r.story_id === gone.id)).toBe(false);
    const before = read();
    index.exec("DROP TABLE docs_v1; DROP TABLE text_v1;");
    expect(await sync()).toMatchObject({ indexed: stories.length - 1, remaining: 0 });
    expect(read()).toEqual(before);
    expect(index.prepare("SELECT count(*) AS n FROM text_v1").get()).toEqual({ n: before.length });
  });

  it("builds a large index over several updates", async () => {
    const { sync, stories } = await setup();
    const runs = [];
    do runs.push(await sync(2)); while (runs.at(-1)!.remaining > 0 && runs.length < 50);
    expect(runs[0]).toMatchObject({ added: 2, indexed: 2, remaining: stories.length - 2 });
    expect(runs.at(-1)).toMatchObject({ indexed: stories.length, remaining: 0 });
  });

  it("reads a limited number of matches, newest first", async () => {
    const { d1, db } = fakeD1();
    const main = { prepare: () => ({ all: async () => ({ results: Array.from({ length: MAX_MATCHES + 50 }, (_, i) => ({ id: `st_${i}`, title: "The storm", excerpt: null, source_id: "s", topics_json: "[]", cluster_id: `cl_${i}` })) }) }) } as any;
    await syncSearchIndex({ main, index: d1, sourceName: (id) => id });
    const ids = (await searchIndex(d1, "the"))!;
    expect(ids).toHaveLength(MAX_MATCHES);
    expect(ids[0]).toBe(`cl_${MAX_MATCHES + 49}`);
    const plan = db.prepare("EXPLAIN QUERY PLAN SELECT d.cluster_id FROM text_v1 CROSS JOIN docs_v1 d ON d.rowid = text_v1.rowid WHERE text_v1 MATCH '\"the\"*' ORDER BY text_v1.rowid DESC LIMIT 300").all().map((r: any) => r.detail).join("; ");
    expect(plan).not.toMatch(/TEMP B-TREE/); // Sorting would read every match.
  });
});

describe("quick search", () => {
  it.each([
    ["every outlet shown", "", ""],
    ["an outlet withdrawn", "bbc-news", ""],
    ["an outlet paused", "", "the-guardian"],
  ])("gives the same answers as unpacking every story, with %s", async (_, withdrawn, paused) => {
    const { main, mainD1, indexD1, sync, store, stories } = await setup();
    const newest = Math.max(...stories.map((s) => Date.parse(s.publishedAt!)));
    // A story listed by a current group whose own group is older: searching further back gives it back to its own.
    const moved = stories.find((s) => s.title.startsWith("Dog rescued"))!;
    const other = stories.find((s) => s.title.startsWith("Scientists discover"))!;
    main.prepare("INSERT INTO cluster_articles (cluster_id, article_id, added_at) VALUES (?, ?, ?)").run(other.clusterId!, moved.id, moved.publishedAt!);
    main.prepare("UPDATE story_clusters SET last_seen_at = ? WHERE id = ?").run(new Date(newest - 10 * 86_400_000).toISOString(), moved.clusterId!);
    await sync();
    const registry = { ...SOURCE_REGISTRY_SEED, feeds: SOURCE_REGISTRY_SEED.feeds.map((f) => (f.sourceId === withdrawn ? { ...f, licenceStatus: "terms_forbid" as const, enabled: false } : f)) };
    if (paused) await store.saveSourceQuarantine({ sourceId: paused, reason: "test", quarantinedAt: new Date(newest).toISOString(), quarantinedBy: "test", releasedAt: null, releasedBy: null, incidentOpenedAt: null });
    const cache = new ReadCache();
    const search = async (q: object, full: boolean) => {
      const s = new D1Store(mainD1, registry);
      s.readCache = cache;
      s.liveDays = 3;
      s.searchDb = indexD1;
      if (full) (s as { searchText?: unknown }).searchText = undefined;
      return (await new BiasLensService({ store: s, registry, registryResolved: true, env: {}, now: () => new Date(newest + 3600_000) }).searchStories(q)) as any;
    };
    const words = [...new Set(stories.flatMap((s) => s.title.split(/\W+/).filter((w) => w.length > 3)))].slice(0, 40);
    const queries = [...words, "penguin rescued", "crickt", "zzqxvv", "the", "guardian", moved.title].flatMap((q) => [{ q }, { q, older: true }, { q, preset: "balanced" }, { q, facets: true, limit: 2 }]);
    let found = 0;
    for (const q of queries) {
      const quick = await search(q, false);
      expect(quick, JSON.stringify(q)).toEqual(await search(q, true));
      found += quick.total;
      for (const i of quick.items) expect([withdrawn, paused]).not.toContain(i.story.sourceId);
    }
    expect(found).toBeGreaterThan(50);
    expect((await search({ q: "penguin rescued" }, false)).total).toBe(withdrawn ? 0 : 1);
    expect((await search({ q: "crickt" }, false)).correctedQuery).toBe("cricket");
  });
});

describe("searching older stories", () => {
  it("looks further back when asked, or when nothing recent matches, and keeps doing so on later pages", async () => {
    const { main, sync, get, stories } = await setup();
    const alone = stories.filter((s) => stories.filter((x) => x.clusterId === s.clusterId).length === 1);
    const newest = String(main.prepare("SELECT max(last_seen_at) AS t FROM story_clusters").get()!.t);
    const past = new Date(Date.parse(newest) - 10 * 86_400_000).toISOString();
    for (const [i, s] of alone.slice(0, 3).entries()) {
      main.prepare("UPDATE articles SET title = ?, published_at = ? WHERE id = ?").run(`Quokka wins regatta ${i}`, past, s.id);
      main.prepare("UPDATE story_clusters SET representative_headline = ?, last_seen_at = ?, first_seen_at = ? WHERE id = ?").run(`Quokka wins regatta ${i}`, past, past, s.clusterId!);
    }
    await sync();
    const page1 = await get("/api/v1/stories?q=quokka&limit=2");
    expect(page1).toMatchObject({ total: 3, searchedDays: 30 });
    const page2 = await get(`/api/v1/stories?q=quokka&limit=2&cursor=${encodeURIComponent(page1.nextCursor)}`);
    expect(page2.searchedDays).toBe(30);
    expect([...page1.items, ...page2.items].map((i: any) => i.cluster.id).sort()).toEqual(alone.slice(0, 3).map((s) => s.clusterId).sort());
    // Filters still apply, and a recent match is enough on its own.
    expect((await get("/api/v1/stories?q=quokka&topic=nothing")).total).toBe(0);
    const recent = stories.find((s) => !alone.slice(0, 3).includes(s))!;
    const word = recent.title.split(/\W+/).sort((a, b) => b.length - a.length)[0];
    expect((await get(`/api/v1/stories?q=${word}`)).searchedDays).toBe(3);
    expect((await get(`/api/v1/stories?q=${word}&older=true`)).searchedDays).toBe(30);
  });

  it("links a story to related ones from before the live window", async () => {
    const { main, sync, get, stories } = await setup();
    const [now, then] = stories.filter((s) => stories.filter((x) => x.clusterId === s.clusterId).length === 1);
    const newest = String(main.prepare("SELECT max(last_seen_at) AS t FROM story_clusters").get()!.t);
    const set = (s: (typeof stories)[number], title: string, at: string) => {
      main.prepare("UPDATE articles SET title = ?, published_at = ? WHERE id = ?").run(title, at, s.id);
      main.prepare("UPDATE story_clusters SET representative_headline = ?, last_seen_at = ?, first_seen_at = ?, topics_json = '[\"politics\"]' WHERE id = ?").run(title, at, at, s.clusterId!);
    };
    set(now, "Grenfell Inquiry report published by Martin Moore-Bick", newest);
    set(then, "Grenfell Inquiry hearings opened by Martin Moore-Bick", new Date(Date.parse(newest) - 9 * 86_400_000).toISOString());
    await sync();
    expect((await get(`/api/v1/clusters/${now.clusterId}/related?minConfidence=0.1`)).links.map((l: any) => l.toClusterId)).toContain(then.clusterId);
  });
});
