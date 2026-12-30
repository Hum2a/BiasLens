import { createRequire } from "node:module";
import { readFileSync, readdirSync } from "node:fs";
import { SOURCE_REGISTRY_SEED } from "@biaslens/shared";
import { describe, expect, it } from "vitest";
import { D1Store, LIVE_WINDOW_DAYS } from "../src/d1";
import worker, { type WorkerEnv } from "../src/index";
import { ReadCache, READ_CACHE_MAX_AGE_MS } from "../src/read-cache";
import { createSandbox } from "../src/sandbox";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
const FULL_TABLE = /FROM (articles WHERE published_at >=|story_clusters WHERE last_seen_at >=|story_clusters c CROSS JOIN)/;

async function setup() {
  const db = new DatabaseSync(":memory:");
  const dir = new URL("../../../migrations/", import.meta.url);
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) db.exec(readFileSync(new URL(f, dir), "utf8"));
  const log: string[] = [];
  const prepare = (sql: string) => {
    let params: any[] = [];
    const stmt = {
      reads: /^\s*SELECT/i.test(sql), // D1 batches return the rows of a SELECT.
      bind: (...a: any[]) => ((params = a), stmt),
      first: async () => (log.push(sql), db.prepare(sql).get(...params) ?? null),
      all: async () => (log.push(sql), { results: db.prepare(sql).all(...params), meta: {} }),
      run: async () => (log.push(sql), { success: true, meta: { changes: Number(db.prepare(sql).run(...params).changes) } }),
    };
    return stmt;
  };
  const DB = { prepare, batch: async (list: any[]) => { const out = []; for (const s of list) out.push(await (s.reads ? s.all() : s.run())); return out; } } as any;
  // Stands for another Worker instance: it shares the database but not the memory.
  const other = new D1Store(DB, SOURCE_REGISTRY_SEED);
  const sample = await createSandbox();
  const [stories, clusters] = await Promise.all([sample.store.listStories(), sample.store.listClusters()]);
  await other.upsertStoriesAndClusters(stories, clusters);
  const env = { DB, WEEKLY_DIGEST_ENABLED: "false" } as unknown as WorkerEnv;
  const health = async () => {
    log.length = 0;
    const res = await worker.fetch(new Request("https://biaslens.test/api/v1/health"), env, {});
    return { counts: ((await res.json()) as any).counts, scans: log.filter((q) => FULL_TABLE.test(q)).length };
  };
  const get = async (path: string) => {
    log.length = 0;
    const res = await worker.fetch(new Request(`https://biaslens.test${path}`), env, {});
    return { status: res.status, text: await res.text(), scans: log.filter((q) => FULL_TABLE.test(q)).length };
  };
  return { db, other, health, get, stories: await other.listStories(), clusters: await other.listClusters() };
}

describe("reading only the rows a story needs", () => {
  it("builds claims and an evidence pack without loading every story", async () => {
    const { get, stories } = await setup();
    const id = stories.find((s) => s.clusterId)!.id;
    for (const path of ["claims", "evidence-pack", "claim-graph"]) {
      const r = await get(`/api/v1/stories/${id}/${path}`);
      expect([path, r.status, r.scans]).toEqual([path, 200, 0]);
    }
  });

  it("finds recent stories by a word in the headline, taking % and _ as they are", async () => {
    const { other, stories } = await setup();
    const word = stories[0]!.title.split(" ")[0]!;
    const find = async (w: string) => (await other.listStories({ headlineHas: { words: [w], since: "2000-01-01T00:00:00.000Z" } })).map((s) => s.id);
    expect(await find(word)).toContain(stories[0]!.id);
    expect(await find("%")).toEqual(stories.filter((s) => s.title.includes("%")).map((s) => s.id));
    expect(await find("_")).toEqual([]);
  });

  it("finds copies of a story, and what named outlets published since a time", async () => {
    const { db, other, stories } = await setup();
    const [a, b, c] = stories;
    db.prepare("UPDATE articles SET duplicate_of = ? WHERE id = ?").run(a!.id, b!.id);
    expect((await other.listStories({ copiesOf: [a!.id] })).map((s) => s.id)).toEqual([b!.id]);
    expect(await other.listStories({ copiesOf: [] })).toEqual([]);
    db.prepare("UPDATE articles SET source_id = 'ons', published_at = '2026-12-20T00:00:00.000Z' WHERE id = ?").run(c!.id);
    const since = (t: string) => other.listStories({ from: { sourceIds: ["ons", "who"], since: t } });
    expect((await since("2026-12-19T00:00:00.000Z")).map((s) => s.id)).toEqual([c!.id]);
    expect(await since("2026-12-21T00:00:00.000Z")).toEqual([]);
  });
});

describe("live window", () => {
  it("lists recent stories only, and still reads older ones by id, group or outlet", async () => {
    const { db, other, get, health, stories } = await setup();
    const all = (await health()).counts;
    const old = stories.find((s) => stories.filter((x) => x.clusterId === s.clusterId).length === 1)!;
    const newest = String(db.prepare("SELECT max(last_seen_at) AS t FROM story_clusters").get()!.t);
    const past = new Date(Date.parse(newest) - 4 * 86_400_000).toISOString();
    db.prepare("UPDATE story_clusters SET last_seen_at = ? WHERE id = ?").run(past, old.clusterId!);
    await other.setClusterLifecycle(stories.find((s) => s.id !== old.id)!.clusterId!, "settled"); // Makes the site reload.
    const live = new D1Store((other as any).db, SOURCE_REGISTRY_SEED);
    live.liveDays = LIVE_WINDOW_DAYS;

    expect((await health()).counts.stories).toBe(all.stories - 1);
    const [ids, clusterIds] = [(await live.listStories()).map((s) => s.id), (await live.listClusters()).map((c) => c.id)];
    expect(ids).not.toContain(old.id);
    expect(ids).toHaveLength(stories.length - 1);
    expect(clusterIds).not.toContain(old.clusterId);
    expect((await live.listStories({ ids: [old.id, "missing"] })).map((s) => s.id)).toEqual([old.id]);
    expect((await live.listStories({ sourceId: old.sourceId })).map((s) => s.id)).toContain(old.id);
    expect((await live.listClusters({ ids: [old.clusterId!] }))[0].articleIds).toEqual([old.id]);
    expect((await live.listStories({ outline: true })).map((s) => s.id)).toContain(old.id);
    expect((await live.listClusters({ outline: true })).find((c) => c.id === old.clusterId)?.articleIds).toEqual([old.id]);
    // The light list holds the same stories and groups, with everything needed to match wording.
    const light = await live.listLiveHeadlines();
    const [fullStories, fullClusters] = [await live.listStories(), await live.listClusters()];
    const wording = (list: typeof fullStories) => list.map((s) => [s.id, s.sourceId, s.title, s.excerpt, s.publishedAt, s.clusterId, s.duplicateOf, s.lifecycle, s.language].join("|")).sort();
    const group = (list: typeof fullClusters) => list.map((c) => [c.id, c.representativeHeadline, c.representativeArticleId, c.firstSeenAt, c.lastSeenAt, c.lifecycle, c.topics, c.sourceIds, c.articleIds].join("|")).sort();
    expect(wording(light.stories)).toEqual(wording(fullStories));
    expect(group(light.clusters)).toEqual(group(fullClusters));
    // A group with a new report keeps its older ones.
    const pair = (await live.listClusters()).find((c) => c.articleIds.length > 1)!;
    db.prepare("UPDATE articles SET published_at = ? WHERE id = ?").run(past, pair.articleIds[1]);
    expect((await live.listStories()).map((s) => s.id)).toContain(pair.articleIds[1]);
    expect((await get(`/api/v1/stories/${old.id}`)).status).toBe(200);
    expect(JSON.parse((await get("/api/v1/stories?q=zzz")).text).searchedDays).toBe(LIVE_WINDOW_DAYS);
  });

  it("keeps the last news it has when updates have stopped, and is not emptied by a story dated in the future", async () => {
    const { db, other, stories } = await setup();
    const live = new D1Store((other as any).db, SOURCE_REGISTRY_SEED);
    live.liveDays = LIVE_WINDOW_DAYS;
    const shift = (days: number) => { for (const c of db.prepare("SELECT id FROM story_clusters").all() as { id: string }[]) db.prepare("UPDATE story_clusters SET last_seen_at = ? WHERE id = ?").run(new Date(Date.now() + days * 86_400_000).toISOString(), c.id); };
    shift(-40);
    expect(await live.listStories()).toHaveLength(stories.length);
    shift(-1);
    db.prepare("UPDATE story_clusters SET last_seen_at = '2099-01-01T00:00:00.000Z' WHERE id = ?").run(stories[0].clusterId!);
    expect(await live.listStories()).toHaveLength(stories.length);
  });

  it("does not read every story to find the recent ones", async () => {
    const { db, other } = await setup();
    const live = new D1Store((other as any).db, SOURCE_REGISTRY_SEED);
    live.liveDays = LIVE_WINDOW_DAYS;
    const seen: string[] = [];
    const inner = (other as any).db;
    (live as any).db = { prepare: (sql: string) => (seen.push(sql), inner.prepare(sql)) };
    await live.listStories();
    await live.listClusters();
    for (const sql of seen) {
      const plan = (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as { detail: string }[]).map((r) => r.detail);
      expect(plan.filter((d) => /^SCAN (articles|story_clusters|cluster_articles)/.test(d) || /idx_articles_lifecycle/.test(d)), plan.join("; ")).toEqual([]);
    }
  });
});

describe("read cache (PRJ-6142)", () => {
  it("loads the tables once, then answers later requests from memory", async () => {
    const { health, get } = await setup();
    const first = await health();
    expect(first.scans).toBe(3);
    expect(first.counts.stories).toBeGreaterThan(1);
    expect(await health()).toEqual({ counts: first.counts, scans: 0 });
    const feed = await get("/api/v1/feed?limit=5");
    expect(feed).toMatchObject({ status: 200, scans: 0 });
    // Handling a request must not alter the shared rows.
    const ids = (t: string) => JSON.parse(t).items.map((i: any) => i.story?.id ?? i.id);
    expect(ids((await get("/api/v1/feed?limit=5")).text)).toEqual(ids(feed.text));
  });

  it("shows every kind of write from another instance on the next request", async () => {
    const { other, health, stories, clusters } = await setup();
    const c = clusters[0];
    const writes: [string, () => Promise<unknown>][] = [
      ["lifecycle", () => other.setClusterLifecycle(c.id, "archived" as any)],
      ["summary", () => other.setClusterSummary(c.id, { summary: "New", summaryAsOf: "2026-12-29T00:00:00Z", summaryVersion: "v", summaryMaterialHash: "h", summaryStale: false, summaryStaleSince: null } as any)],
      ["upsert", () => other.upsertStoriesAndClusters([{ ...stories[0], title: "Changed", contentHash: "changed" }], [])],
      ["dataset", () => other.replaceDataset([{ ...stories[0], title: "Changed again", contentHash: "changed_again" }], [])],
      ["prune", () => other.pruneForRetention({ logCut: "2000-01-01", storyCut: "2000-01-01", nowIso: "2026-12-29T00:00:00Z" })],
    ];
    await health();
    for (const [name, write] of writes) {
      await write();
      expect((await health()).scans, name).toBe(3);
      expect((await health()).scans, name).toBe(0);
    }
    // Re-ingesting the same story changes nothing, so nothing reloads.
    await other.upsertStoriesAndClusters([{ ...stories[0], title: "Changed again", contentHash: "changed_again" }], []);
    expect((await health()).scans).toBe(0);
  });

  it("drops a removed story on the next request", async () => {
    const { other, health, stories, clusters } = await setup();
    const spare = stories.find((s) => clusters.every((c) => c.representativeArticleId !== s.id) && stories.every((o) => o.duplicateOf !== s.id)) ?? { ...stories[0], id: "st_spare", url: "https://example.org/spare", canonicalUrl: "https://example.org/spare", guid: "spare", contentHash: "spare" };
    if (spare.id === "st_spare") await other.upsertStoriesAndClusters([spare], []);
    const withSpare = (await health()).counts.stories;
    await other.deleteStory(spare.id);
    expect((await health()).counts.stories).toBe(withSpare - 1);
  });

  it("reloads after an hour even if the stamp never changed", async () => {
    let now = 0;
    let loads = 0;
    const cache = new ReadCache(() => now);
    const read = () => cache.together(["k"], "v", async () => ({ k: [++loads] })).then((r) => r.k);
    await read();
    now = READ_CACHE_MAX_AGE_MS - 1;
    expect(await read()).toEqual([1]);
    now = READ_CACHE_MAX_AGE_MS;
    expect(await read()).toEqual([2]);
  });

  it("wraps every statement that writes these tables", () => {
    // Prepared upserts and batch helpers only run inside upsertStoriesAndClusters and replaceDataset.
    const src = readFileSync(new URL("../src/d1.ts", import.meta.url), "utf8");
    const allowed = ["prepareUpsertStory", "prepareUpsertCluster", "clusterWrites", "storyWritesInFkOrder", "pruneTables"];
    const methods = src.split(/\n  (?=(?:private )?(?:async )?[a-zA-Z]+\()/);
    const writers = methods.filter((m) => /(INSERT[^`]*INTO|UPDATE|DELETE FROM) (articles|story_clusters|cluster_articles)\b/.test(m));
    expect(writers.length).toBeGreaterThan(4);
    for (const m of writers) {
      const name = m.match(/^(?:private )?(?:async )?([a-zA-Z]+)/)![1];
      if (!allowed.includes(name)) expect(m, name).toContain("this.writeReadModel(");
    }
  });
});
