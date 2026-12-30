import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { SOURCE_REGISTRY_SEED } from "@biaslens/shared";
import { runPipeline } from "@biaslens/core";
import { createApp } from "../src/app";
import { D1Store, type D1Like } from "../src/d1";
import { cleanUpDrill, runPipelineDrill } from "../src/pipeline-drill";
import { buildSandboxPipeline, SANDBOX_NOW_ISO } from "../src/sandbox";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
const dir = new URL("../../../migrations/", import.meta.url);

function database() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) db.exec(readFileSync(new URL(f, dir), "utf8"));
  const d1: D1Like = {
    prepare(query: string) {
      let params: unknown[] = [];
      const stmt = {
        query,
        bind(...args: unknown[]) { params = args; return stmt; },
        async first<T = unknown>() { return (db.prepare(query).get(...(params as never[])) ?? null) as T | null; },
        async all<T = unknown>() { return { results: db.prepare(query).all(...(params as never[])) as T[] }; },
        async run() { return { success: true, meta: { changes: Number(db.prepare(query).run(...(params as never[])).changes) } }; },
      };
      return stmt;
    },
    async batch(statements) {
      db.exec("BEGIN");
      try {
        const out: unknown[] = [];
        for (const s of statements as any[]) out.push(/^\s*SELECT/i.test(s.query) ? await s.all() : await s.run());
        db.exec("COMMIT");
        return out;
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
  };
  return { db, d1 };
}

describe("pipeline drill (PRJ-6068)", () => {
  it("takes made-up stories through every stage, survives failures and cleans up", async () => {
    const { db, d1 } = database();
    let tick = 0;
    const now = () => new Date(Date.parse(SANDBOX_NOW_ISO) + tick++);
    const store = new D1Store(d1, SOURCE_REGISTRY_SEED);
    const sample = buildSandboxPipeline(now());
    await store.upsertStoriesAndClusters(sample.stories, sample.clusters);
    const counts = () => ["articles", "story_clusters", "cluster_articles", "feeds", "publishers", "ingest_dlq"].map((t) => (db.prepare(`SELECT count(*) AS n FROM ${t}`).get() as any).n);
    const start = counts();
    const app = createApp({ store: new D1Store(d1, SOURCE_REGISTRY_SEED), env: { RATE_LIMIT_DISABLED: "1", ALLOW_ANON_READ: "1" }, now });
    const checks = await runPipelineDrill({
      db: d1,
      now,
      tag: "tagone",
      call: async (method, path, body) => {
        const res = await app.request(path, { method, headers: { "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
        return { status: res.status, json: await res.json() };
      },
    });
    for (const c of checks) expect(c.ok, `${c.stage}: ${c.detail}`).toBe(true);
    expect(checks).toHaveLength(9);
    await cleanUpDrill(d1);
    expect(counts()).toEqual(start);
  });

  it("leaves out an item that crashes and keeps the rest", async () => {
    const feed = SOURCE_REGISTRY_SEED.feeds[0];
    const good = { title: "Council approves new tram line for the city centre", url: "https://example.com/a", publishedAt: SANDBOX_NOW_ISO } as any;
    const bad = { url: "https://example.com/b", get title(): string { throw new TypeError("bad item"); } } as any;
    const out = runPipeline([{ item: bad, feed }, { item: good, feed }], { now: new Date(SANDBOX_NOW_ISO) });
    expect(out.stories.map((s) => s.title)).toEqual([good.title]);
    expect(out.failed).toEqual([{ feedId: feed.id, sourceId: feed.sourceId, url: "https://example.com/b", errorClass: "TypeError", errorMessage: "bad item" }]);
  });
});
