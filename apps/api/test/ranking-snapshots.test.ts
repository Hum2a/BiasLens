import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { PRESETS, SOURCE_REGISTRY_SEED } from "@biaslens/shared";
import { createApp } from "../src/app";
import { makeApiKeyRecord } from "../src/auth";
import { D1Store, type D1Like } from "../src/d1";
import { cutText, packText, unpackText, RANKING_SNAPSHOT_MAX_AGE_MINUTES } from "../src/ranking-snapshot";
import { buildSandboxPipeline, SANDBOX_NOW_ISO } from "../src/sandbox";
import { BiasLensService } from "../src/service";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
const dir = new URL("../../../migrations/", import.meta.url);

async function setup() {
  const db = new DatabaseSync(":memory:");
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) db.exec(readFileSync(new URL(f, dir), "utf8"));
  let listReads = 0;
  const failing = { save: false };
  const d1: D1Like = {
    prepare(query: string) {
      let params: unknown[] = [];
      const rows = () => {
        if (/^SELECT \* FROM articles WHERE lifecycle/.test(query)) listReads++;
        return db.prepare(query).all(...(params as never[]));
      };
      const stmt = {
        query,
        bind(...args: unknown[]) { params = args; return stmt; },
        async first<T = unknown>() { return (db.prepare(query).get(...(params as never[])) ?? null) as T | null; },
        async all<T = unknown>() { return { results: rows() as T[] }; },
        async run() { return { success: true, meta: { changes: Number(db.prepare(query).run(...(params as never[])).changes) } }; },
      };
      return stmt;
    },
    async batch(statements) {
      db.exec("BEGIN");
      try {
        const out: unknown[] = [];
        for (const s of statements as any[]) {
          if (failing.save && /INTO ranking_snapshot_parts/.test(s.query)) throw new Error("D1 is down");
          out.push(/^\s*SELECT/i.test(s.query) ? await s.all() : await s.run());
        }
        db.exec("COMMIT");
        return out;
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
  };
  const store = new D1Store(d1, SOURCE_REGISTRY_SEED);
  let now = new Date(SANDBOX_NOW_ISO);
  const { stories, clusters } = buildSandboxPipeline(now);
  await store.upsertStoriesAndClusters(stories, clusters);
  const admin = await makeApiKeyRecord({ agent: "admin", scopes: ["admin", "stories:read"], key: "bl_live_rnk1_ranking_secret_01" });
  await store.saveApiKey(admin.record);
  const app = createApp({ store, env: { RATE_LIMIT_DISABLED: "1" }, now: () => now });
  const req = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, { method, headers: { "content-type": "application/json", authorization: `Bearer ${admin.plaintext}` }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, json: (await res.json()) as any };
  };
  const mcp = async (name: string, args: unknown) => JSON.parse((await req("POST", "/api/v1/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })).json.result.content[0].text);
  return { db, store, req, mcp, failing, reads: () => listReads, later: (minutes: number) => { now = new Date(now.getTime() + minutes * 60_000); }, service: new BiasLensService({ store, registry: SOURCE_REGISTRY_SEED, now: () => now }) };
}
const order = (items: any[]) => items.map((i) => [i.rank, i.clusterId, i.composite]);

describe("saved rankings (PRJ-6081)", () => {
  it("gives the site, API, MCP and meme pick the same ranking, without loading every story", async () => {
    const { req, mcp, service, reads } = await setup();
    const runs = await service.publishRankings();
    expect(runs.map((r) => r.preset).sort()).toEqual(Object.keys(PRESETS).sort());
    const before = reads();
    const feed = (await req("GET", "/api/v1/feed?preset=meme-hunt")).json;
    const rank = (await req("POST", "/api/v1/rank", { preset: "meme-hunt", limit: 50 })).json;
    const tool = await mcp("rank_stories", { preset: "meme-hunt", limit: 50 });
    const pick = (await req("POST", "/api/v1/pick", { preset: "meme-hunt", mode: "full" })).json;
    const id = runs.find((r) => r.preset === "meme-hunt")!.snapshotId;
    expect([feed.snapshot.id, rank.snapshot.id, tool.snapshot.id, pick.ranking.snapshot.id]).toEqual([id, id, id, id]);
    expect(order(rank.items)).toEqual(order(feed.items));
    expect(order(tool.items)).toEqual(order(feed.items));
    expect(rank.total).toBe(runs.find((r) => r.preset === "meme-hunt")!.ranked);
    expect(reads()).toBe(before);
  });

  it("matches a live ranking, and each score adds up from its parts", async () => {
    const { req, service } = await setup();
    await service.publishRankings();
    for (const preset of Object.keys(PRESETS)) {
      const saved = (await req("POST", "/api/v1/rank", { preset, limit: 50 })).json;
      const live = (await req("POST", "/api/v1/rank", { preset, limit: 50, weights: PRESETS[preset as keyof typeof PRESETS].weights })).json;
      expect(saved.snapshot, preset).toBeTruthy();
      expect(live.snapshot, preset).toBeNull();
      expect(order(saved.items), preset).toEqual(order(live.items));
      expect(saved.diversityGuardrail, preset).toEqual(live.diversityGuardrail);
      for (const i of saved.items) {
        const sum = i.contributions.reduce((a: number, c: any) => a + c.contribution, 0) * i.riskAdjustment.multiplier;
        expect(Math.abs(sum - i.composite), `${preset} ${i.headline}`).toBeLessThan(0.1);
      }
    }
  });

  it("makes a new ranking when stories, hidden outlets or the time change", async () => {
    const { req, store, later } = await setup();
    const feed = async () => (await req("GET", "/api/v1/feed?preset=balanced")).json;
    const one = await feed();
    expect((await feed()).snapshot).toEqual(one.snapshot);
    // A takedown shows at once.
    const gone = one.items[0].clusterId;
    await store.setClusterLifecycle(gone, "takedown");
    const two = await feed();
    expect(two.snapshot.id).not.toBe(one.snapshot.id);
    expect(two.items.some((i: any) => i.clusterId === gone)).toBe(false);
    // So does a quarantined outlet.
    const outlet = (await store.getStory(two.items[0].storyId))!.sourceId;
    await store.saveSourceQuarantine({ sourceId: outlet, reason: "test", quarantinedAt: SANDBOX_NOW_ISO, quarantinedBy: "admin", releasedAt: null, releasedBy: null, incidentOpenedAt: null });
    const three = await feed();
    expect(three.items.some((i: any) => i.sourceName === two.items[0].sourceName)).toBe(false);
    later(RANKING_SNAPSHOT_MAX_AGE_MINUTES - 1);
    expect((await feed()).snapshot.id).toBe(three.snapshot.id);
    later(2);
    expect((await feed()).snapshot.id).not.toBe(three.snapshot.id);
  });

  it("saves all presets or none, and still answers when saving fails", async () => {
    const { req, db, service, failing } = await setup();
    failing.save = true;
    await expect(service.publishRankings()).rejects.toThrow();
    expect(db.prepare("SELECT count(*) AS n FROM ranking_snapshots").get()).toEqual({ n: 0 });
    const feed = await req("GET", "/api/v1/feed?preset=balanced");
    expect(feed.status).toBe(200);
    expect(feed.json.items.length).toBeGreaterThan(3);
  });

  it("goes back to the earlier order when an update is undone, and never rewrites a saved ranking (PRJ-6056)", async () => {
    const { db, req, service, store } = await setup();
    await service.publishRankings();
    const feed = async () => (await req("GET", "/api/v1/feed?preset=meme-hunt")).json;
    const before = await feed();
    const saved = () => db.prepare("SELECT s.*, p.body FROM ranking_snapshots s JOIN ranking_snapshot_parts p USING (snapshot_id) WHERE preset = 'meme-hunt'").all() as any[];
    const first = saved()[0];

    const top = (await store.getStory(before.items[0].storyId))!;
    const cluster = (await store.getCluster(before.items[0].clusterId))!;
    const dull = { ...top, title: "Changed by the update", lifecycle: "archived" as const };
    await store.upsertStoriesAndClusters([dull], [{ ...cluster, lifecycle: "archived" }], { editionId: "ed_x", createdAt: "2026-12-28T13:00:00.000Z" });
    const during = await feed();
    expect(during.snapshot.id).not.toBe(before.snapshot.id);
    expect(order(during.items)).not.toEqual(order(before.items));

    await store.rollbackEditions(["ed_x"], "admin", "2026-12-28T13:05:00.000Z");
    const after = await feed();
    expect(order(after.items)).toEqual(order(before.items));

    // Saving under an id that is taken fails and leaves the old one as it was.
    const [now] = saved();
    const copy = JSON.parse(await unpackText(now.body));
    await expect(store.rankings.save([{ ...copy, items: [] }])).rejects.toThrow();
    expect(saved()).toEqual([now]);
    expect(first.snapshot_id).toBe(before.snapshot.id);
  });

  it("ranks live for custom weights, filters and allowRisky", async () => {
    const { req } = await setup();
    expect((await req("GET", "/api/v1/feed?preset=balanced&maxRisk=30")).json.snapshot).toBeNull();
    expect((await req("GET", "/api/v1/feed?preset=balanced&allowRisky=1")).json.snapshot).toBeNull();
    expect((await req("POST", "/api/v1/rank", { weights: { freshness: 1 } })).json.snapshot).toBeNull();
  });

  it("records duration and candidates for each run, keeping one full copy per preset", async () => {
    const { req, db, service, later } = await setup();
    await service.publishRankings();
    later(60);
    await service.publishRankings();
    const { runs } = (await req("GET", "/api/v1/admin/rankings?limit=100")).json;
    const presets = Object.keys(PRESETS).length;
    expect(runs).toHaveLength(presets * 2);
    for (const r of runs) {
      expect(r).toMatchObject({ builtBy: "ingestion", durationMs: expect.any(Number), candidates: expect.any(Number) });
      expect(r.candidates).toBeGreaterThanOrEqual(r.ranked + r.excluded);
    }
    expect((db.prepare("SELECT count(DISTINCT snapshot_id) AS n FROM ranking_snapshot_parts").get() as any).n).toBe(presets);
  });

  it("compresses text and cuts it into parts that join back exactly", async () => {
    const long = JSON.stringify(Array.from({ length: 3000 }, (_, i) => ({ headline: `Café “reopens” 😀 ${i % 50}`, score: i })));
    const packed = await packText(long);
    expect(packed.length).toBeLessThan(long.length / 5);
    expect(await unpackText(cutText(packed, 1000).join(""))).toBe(long);
    const text = "a😀é".repeat(500);
    const parts = cutText(text, 100);
    expect(parts.join("")).toBe(text);
    for (const p of parts) {
      expect(Buffer.byteLength(p)).toBeLessThanOrEqual(100);
      expect(Buffer.from(p, "utf8").toString("utf8")).toBe(p);
    }
  });
});
