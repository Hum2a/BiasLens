import { createRequire } from "node:module";
import { readFileSync, readdirSync } from "node:fs";
import { SOURCE_REGISTRY_SEED } from "@biaslens/shared";
import { describe, expect, it } from "vitest";
import { D1Store } from "../src/d1";
import worker, { type WorkerEnv } from "../src/index";
import { ReadCache, READ_CACHE_MAX_AGE_MS } from "../src/read-cache";
import { createSandbox } from "../src/sandbox";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
const FULL_TABLE = /FROM (articles WHERE lifecycle IN|story_clusters$|cluster_articles ORDER BY added_at$)/;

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
