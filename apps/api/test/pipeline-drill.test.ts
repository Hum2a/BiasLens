import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { SOURCE_REGISTRY_SEED } from "@biaslens/shared";
import { runPipeline } from "@biaslens/core";
import { createApp } from "../src/app";
import { D1Store, type D1Like } from "../src/d1";
import { SafeFetcher } from "@biaslens/ingestion";
import { IngestionStore, runBudgetedIngestion } from "../src/ingestion-runner";
import { meterD1 } from "../src/usage-gate";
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
  it("records each update where the site reads it, also when a working database is in use", async () => {
    const { d1 } = database();
    const inNeon: string[] = [];
    const neon = { saveIngestionRun: async (r: { runId: string }) => void inNeon.push(r.runId) };
    const run = { runId: "run_x", startedAt: SANDBOX_NOW_ISO, finishedAt: SANDBOX_NOW_ISO, feedsAttempted: 2, feedsOk: 2, feedsNotModified: 0, feedsError: 0, feedsSkipped: 0, rawItems: 9, stories: 7, clusters: 5, errors: [] };
    await new IngestionStore(d1, SOURCE_REGISTRY_SEED, neon as never, { ops: 0 }).saveIngestionRun(run as never);
    expect(inNeon).toEqual(["run_x"]);
    expect(await new D1Store(d1, SOURCE_REGISTRY_SEED).listIngestionRuns()).toMatchObject([{ runId: "run_x", stories: 7 }]);
  });

  it("reuses stored results for unchanged stories, with the same outcome as working them out again", () => {
    const now = new Date(SANDBOX_NOW_ISO);
    const { publishers, feeds } = SOURCE_REGISTRY_SEED;
    const at = (h: number) => new Date(now.getTime() - h * 3600_000).toISOString();
    const item = (title: string, n: number, h: number, feed = feeds[0]) => ({ item: { title, url: `https://example.com/${n}`, excerpt: "A short note.", publishedAt: at(h) } as any, feed });
    const first = [item("Zeppelin museum in Quorrington reopens after badger flood", 1, 9), item("Council approves tram line for city centre", 2, 9)];
    const recent = runPipeline(first, { now: new Date(at(8)), publishers, feeds }).stories;
    const other = feeds.find((f) => f.sourceId !== feeds[0].sourceId)!;
    const next = [...first, item("Quorrington zeppelin museum reopens following badger flood", 3, 1, other), item("Marmalade festival halted by accordion shortage", 4, 1)];
    // A changed scoring version would normally be recomputed too, so mark the stored story to see whether it is reused.
    recent[1].personas = "stored" as never;
    const out = runPipeline(next, { now, publishers, feeds, recent });
    expect(out.stories).toHaveLength(4);
    const [museum, tram, report] = out.stories;
    expect(tram.personas).toBe("stored");
    expect(out.clusters.some((c) => c.articleIds.includes(tram.id))).toBe(false);
    expect(report.clusterId).toBe(museum.clusterId);
    expect(out.clusters.find((c) => c.id === museum.clusterId)!.articleIds.sort()).toEqual([museum.id, report.id].sort());
    // A new headline is worked out again and keeps its id.
    const edited = runPipeline([item("Council rejects tram line for city centre", 2, 9)], { now, publishers, feeds, recent });
    expect(edited.stories[0]).toMatchObject({ id: tram.id, clusterId: tram.clusterId, title: "Council rejects tram line for city centre" });
    expect(edited.stories[0].personas).not.toBe("stored");
    expect(edited.clusters).toHaveLength(1);
  });

  it("runs one update at a time (PRJ-6047)", async () => {
    const { db, d1 } = database();
    const run = (ms: number) => runBudgetedIngestion({ env: { DB: d1 } as never, trigger: "admin", feedIds: [], maxFeeds: 0, now: () => new Date(Date.parse(SANDBOX_NOW_ISO) + ms) });
    const statuses = (await Promise.all([run(0), run(1)])).map((r) => r.status);
    expect(statuses.sort()).toEqual(["ok", "skipped_running"]);
    expect((await run(2)).status).toBe("ok");
    // A run that died is given up after 20 minutes, so it cannot block updates for good.
    db.prepare("UPDATE usage_runs SET status = 'running', started_at = ? WHERE run_id = (SELECT max(run_id) FROM usage_runs)").run(new Date(Date.parse(SANDBOX_NOW_ISO)).toISOString());
    expect((await run(19 * 60_000)).status).toBe("skipped_running");
    expect((await run(21 * 60_000)).status).toBe("ok");
  });

  it("notices a run that was killed, and fetches its feeds in full again", async () => {
    const { db, d1 } = database();
    const base = SOURCE_REGISTRY_SEED.feeds[0];
    const registry = { ...SOURCE_REGISTRY_SEED, feeds: [base] };
    const sent: (string | null)[] = [];
    const fetcher = new SafeFetcher({ perHostMinIntervalMs: 0, retries: 0, fetchImpl: async (url, init) => {
      if (url.endsWith("/robots.txt")) return new Response("", { status: 404 });
      sent.push(new Headers(init?.headers).get("if-none-match"));
      return new Response(`<rss version="2.0"><channel><title>x</title><item><title>Council approves tram line</title><link>https://example.com/a</link><pubDate>${new Date(SANDBOX_NOW_ISO).toUTCString()}</pubDate></item></channel></rss>`, { headers: { "content-type": "application/rss+xml", etag: '"v1"' } });
    } });
    let hour = 1;
    const run = (kill = false) => {
      const start = Date.parse(SANDBOX_NOW_ISO) + hour++ * 3600_000;
      let finish = () => {};
      // Never answering once stories are being compared is as close as a test gets to Cloudflare stopping the Worker.
      const stuck = new Promise<never>(() => {});
      const died = new Promise<void>((r) => { finish = r; });
      const dbNow: D1Like = !kill ? d1 : { ...d1, prepare: (sql) => { if (/content_hash, title, excerpt, duplicate_of/.test(sql)) { finish(); return { bind: () => dbNow.prepare(sql), all: () => stuck, first: () => stuck, run: () => stuck } as any; } return d1.prepare(sql); } };
      const done = runBudgetedIngestion({ env: { DB: dbNow }, trigger: "cron", registry, fetcher, forceAll: true, now: () => new Date(start), resolveHost: async () => ["93.184.216.34"] });
      return kill ? died : done;
    };
    await run(true);
    expect(db.prepare("SELECT status FROM usage_runs").all()).toEqual([{ status: "running" }]);
    await run();
    await run();
    expect(sent).toEqual([null, null, '"v1"']);
    expect(db.prepare("SELECT status FROM usage_runs ORDER BY started_at").all()).toEqual([{ status: "killed" }, { status: "ok" }, { status: "ok" }]);
    expect(db.prepare("SELECT count(*) AS n FROM usage_alerts WHERE kind = 'ingestion_run_killed'").get()).toEqual({ n: 1 });
  });

  it("saves a new risk score, counts its writes once, and shows a feed it could not check as failing", async () => {
    const { db, d1 } = database();
    const [ok, blocked] = [SOURCE_REGISTRY_SEED.feeds[0], SOURCE_REGISTRY_SEED.feeds.find((f) => f.enabled && f.kind === "rss" && new URL(f.url).host !== new URL(SOURCE_REGISTRY_SEED.feeds[0].url).host)!];
    const registry = { ...SOURCE_REGISTRY_SEED, feeds: [ok, blocked] };
    const fetcher = new SafeFetcher({ perHostMinIntervalMs: 0, retries: 0, fetchImpl: async (url) => {
      if (new URL(url).host === new URL(blocked.url).host) return new Response("no", { status: 403 });
      if (url.endsWith("/robots.txt")) return new Response("", { status: 404 });
      return new Response(`<rss version="2.0"><channel><title>x</title><item><title>Three children die in house fire</title><link>https://example.com/a</link><pubDate>${new Date(SANDBOX_NOW_ISO).toUTCString()}</pubDate></item></channel></rss>`, { headers: { "content-type": "application/rss+xml" } });
    } });
    // Each change counts as one row written, as D1 reports it.
    const counted: D1Like = { ...d1, prepare: (sql) => {
      const wrap = (s: any): any => ({ query: sql, bind: (...a: unknown[]) => wrap(s.bind(...a)), first: () => s.first(), all: () => s.all(), run: async () => { const r = await s.run(); return { ...r, meta: { ...r.meta, rows_written: r.meta.changes } }; } });
      return wrap(d1.prepare(sql));
    } };
    const outer = { rowsRead: 0, rowsWritten: 0 };
    const run = (h: number) => runBudgetedIngestion({ env: { DB: meterD1(counted, outer) } as never, trigger: "cron", registry, fetcher, forceAll: true, now: () => new Date(Date.parse(SANDBOX_NOW_ISO) + h * 3600_000), resolveHost: async () => ["93.184.216.34"] });
    const first = await run(1);
    expect(first.stories).toMatchObject({ new: 1 });
    expect(first.d1RowsWritten).toBeGreaterThan(0);
    expect(outer.rowsWritten).toBe(0);
    expect((db.prepare("SELECT d1_rows_written AS n FROM usage_ledger").get() as any).n).toBe(first.d1RowsWritten);

    const risk = () => (db.prepare("SELECT json_extract(scores_json, '$.risk.score') AS n FROM articles").get() as any).n;
    const right = risk();
    db.prepare("UPDATE articles SET scores_json = json_set(scores_json, '$.risk.score', 0)").run();
    expect((await run(2)).stories).toMatchObject({ changed: 1 });
    expect(risk()).toBe(right);
    expect(right).toBeGreaterThanOrEqual(60);
    expect((await run(3)).stories).toMatchObject({ changed: 0, unchanged: 1 });

    expect(db.prepare("SELECT last_error_class AS c, last_success_at AS s, consecutive_failures AS n FROM feeds WHERE id = ?").get(blocked.id)).toEqual({ c: "ROBOTS_UNAVAILABLE", s: null, n: 3 });
    expect((db.prepare("SELECT error_message AS m FROM fetch_attempts WHERE feed_id = ? LIMIT 1").get(blocked.id) as any).m).toMatch(/robots_unavailable.*403/);
  });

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
    expect(checks).toHaveLength(11);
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
