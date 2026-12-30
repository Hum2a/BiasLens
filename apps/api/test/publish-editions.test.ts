import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { SOURCE_REGISTRY_SEED, type Story, type StoryCluster } from "@biaslens/shared";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { makeApiKeyRecord } from "../src/auth";
import { D1Store } from "../src/d1";
import { editionProblem } from "../src/ingestion-runner";
import { ReadCache } from "../src/read-cache";
import { createSandbox } from "../src/sandbox";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
const T0 = "2026-12-30T06:00:00.000Z";
const T1 = "2026-12-30T13:00:00.000Z";
const T2 = "2026-12-30T20:00:00.000Z";

const publishing = (sql: string) => /read_model_edition|(INTO|UPDATE|FROM) (articles|story_clusters|cluster_articles)\b/.test(sql) && !/^\s*SELECT/i.test(sql);

/** SQLite with every migration. Batches are transactions, as in D1. `failAt` stands for the run being killed at that statement. */
function database() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  const dir = new URL("../../../migrations/", import.meta.url);
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) db.exec(readFileSync(new URL(f, dir), "utf8"));
  const state = { failAt: -1, reached: 0 };
  const prepare = (sql: string) => {
    let params: any[] = [];
    const stmt: any = {
      sql,
      now: () => (/^\s*SELECT/i.test(sql) ? { results: db.prepare(sql).all(...params), meta: {} } : { results: [], meta: { changes: Number(db.prepare(sql).run(...params).changes) } }),
      bind: (...a: any[]) => ((params = a), stmt),
      first: async () => db.prepare(sql).get(...params) ?? null,
      all: async () => ({ results: db.prepare(sql).all(...params), meta: {} }),
      run: async () => stmt.now(),
    };
    return stmt;
  };
  const batch = async (list: any[]) => {
    db.exec("BEGIN");
    try {
      const out = list.map((s) => {
        // Counts the publishing statements only, across batches, so splitting them up would be caught.
        if (publishing(s.sql) && state.reached++ === state.failAt) throw new Error("killed");
        return s.now();
      });
      db.exec("COMMIT");
      return out;
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  };
  return { db, state, DB: { prepare, batch } as any };
}

const dump = (db: any) => ({
  stories: db.prepare("SELECT * FROM articles ORDER BY id").all(),
  clusters: db.prepare("SELECT * FROM story_clusters ORDER BY id").all(),
  links: db.prepare("SELECT * FROM cluster_articles ORDER BY cluster_id, article_id").all(),
});

/** One edition live, and a second that changes a story, adds a story and a cluster, and moves a story into it. */
async function setup() {
  const base = database();
  const store = new D1Store(base.DB, SOURCE_REGISTRY_SEED);
  const sample = await createSandbox();
  const [allStories, allClusters] = await Promise.all([sample.store.listStories(), sample.store.listClusters()]);
  const multi = allClusters.find((c) => c.articleIds.length >= 2)!;
  const extra = allClusters.find((c) => c.id !== multi.id && c.articleIds.length === 1)!;
  const newStory = allStories.find((s) => s.id === extra.articleIds[0])!;
  const stories = allStories.filter((s) => s.id !== newStory.id && s.duplicateOf !== newStory.id);
  const known = new Set(stories.map((s) => s.id));
  const clusters = allClusters.filter((c) => c.id !== extra.id && c.articleIds.every((id) => known.has(id)));
  await store.upsertStoriesAndClusters(stories, clusters, { editionId: "ed_1", createdAt: T0 });

  const movedId = multi.articleIds.find((id) => id !== multi.representativeArticleId && !stories.some((s) => s.duplicateOf === id))!;
  const moved: Story = { ...stories.find((s) => s.id === movedId)!, clusterId: extra.id };
  const changed: Story = { ...stories.find((s) => s.id === multi.representativeArticleId)!, title: "Changed by the second edition" };
  const nextStories: Story[] = [changed, moved, newStory];
  const nextClusters: StoryCluster[] = [
    { ...multi, representativeHeadline: "Changed by the second edition", articleIds: multi.articleIds.filter((id) => id !== movedId) },
    { ...extra, articleIds: [newStory.id, movedId] },
  ];
  const publishNext = (s = store) => s.upsertStoriesAndClusters(nextStories, nextClusters, { editionId: "ed_2", createdAt: T1 });
  return { ...base, store, publishNext, multi, extra, newStory, movedId, changed };
}

describe("atomic publishing (PRJ-6082)", () => {
  it("leaves the previous edition untouched wherever the run is killed", async () => {
    const { db, state, store, publishNext } = await setup();
    const before = dump(db);
    const statements = 9 + 3 + 2 + 2 + 1; // undo copies, stories, clusters, new links, old link
    for (state.failAt = 0; state.failAt < statements; state.failAt++) {
      state.reached = 0;
      await expect(publishNext(), `statement ${state.failAt}`).rejects.toThrow("killed");
      expect(dump(db)).toEqual(before);
    }
    expect((await store.listEditions()).map((e) => e.editionId)).toEqual(["ed_1"]);
    state.failAt = -1;
    state.reached = 0;
    await publishNext();
    expect(state.reached).toBe(statements);
    expect(dump(db)).not.toEqual(before);
  });

  it("never shows readers a mix of two editions", async () => {
    const { DB, publishNext, extra, multi, movedId } = await setup();
    const readers = Array.from({ length: 40 }, () => {
      const s = new D1Store(DB, SOURCE_REGISTRY_SEED);
      s.readCache = new ReadCache();
      return s;
    });
    const read = async (s: D1Store, turns: number) => {
      for (let i = 0; i < turns; i++) await Promise.resolve();
      const clusters = await s.listClusters();
      for (let i = 0; i < turns % 7; i++) await Promise.resolve();
      const stories = await s.listStories();
      return {
        added: clusters.some((c) => c.id === extra.id),
        headline: clusters.find((c) => c.id === multi.id)!.representativeHeadline === "Changed by the second edition",
        story: stories.some((x) => x.title === "Changed by the second edition"),
        moved: stories.find((x) => x.id === movedId)!.clusterId === extra.id,
      };
    };
    const [seen] = await Promise.all([Promise.all(readers.map((s, i) => read(s, i * 3))), publishNext()]);
    for (const r of seen) expect(new Set(Object.values(r)).size, JSON.stringify(r)).toBe(1);
    expect(seen.some((r) => r.added)).toBe(true);
    expect(seen.some((r) => !r.added)).toBe(true);
  });

  it("does not combine shared copies that were loaded at different times", async () => {
    const held = new Map<string, any>();
    const shared = { get: async (k: string) => held.get(k), set: async (k: string, v: any) => void held.set(k, v) };
    let n = 0;
    const load = async () => ({ a: [++n], b: [n] });
    const cache = () => new ReadCache(() => 0, () => shared);
    expect(await cache().together(["a", "b"], "v", load)).toEqual({ a: [1], b: [1] });
    expect(await cache().together(["a", "b"], "v", load)).toEqual({ a: [1], b: [1] });
    held.set("a", { ...held.get("a"), rows: [99], set: "another load" });
    expect(await cache().together(["a", "b"], "v", load)).toEqual({ a: [2], b: [2] });
  });

  it("refuses an update when many records are broken, and allows a few", async () => {
    const { store } = await setup();
    const [stories, clusters] = [await store.listStories(), await store.listClusters()];
    expect(editionProblem(stories, clusters)).toBeNull();
    expect(editionProblem(stories.map((s) => ({ ...s, title: " " })), clusters)).toContain("stories have no headline");
    expect(editionProblem(stories, clusters.map((c) => ({ ...c, articleIds: [] })))).toContain("clusters have no headline");
    const many = Array.from({ length: 100 }, () => stories[0]);
    expect(editionProblem([...many, { ...stories[0], title: "" }], clusters)).toBeNull();
  });
});

describe("edition rollback (PRJ-6082)", () => {
  it("puts back exactly what was live, and archives what the edition added", async () => {
    const { db, store, publishNext, extra, newStory } = await setup();
    const before = dump(db);
    await publishNext();
    const started = performance.now();
    await store.rollbackEditions(["ed_2"], "admin", T2);
    expect(performance.now() - started).toBeLessThan(5_000);
    const after = dump(db);
    expect(after.stories.filter((r: any) => r.id !== newStory.id)).toEqual(before.stories);
    expect(after.clusters.filter((r: any) => r.id !== extra.id)).toEqual(before.clusters);
    expect(after.links).toEqual(before.links);
    expect(after.stories.find((r: any) => r.id === newStory.id)).toMatchObject({ lifecycle: "archived" });
    expect(after.clusters.find((r: any) => r.id === extra.id)).toMatchObject({ lifecycle: "archived" });
    // The same update can be published again afterwards.
    await store.upsertStoriesAndClusters([newStory], [{ ...extra, articleIds: [newStory.id] }], { editionId: "ed_3", createdAt: T2 });
    expect((await store.getStory(newStory.id))!.lifecycle).toBe("active");
    expect((await store.getCluster(extra.id))!.articleIds).toEqual([newStory.id]);
  });

  it("does not bring back a story removed after the edition, or a cluster in quarantine", async () => {
    const { db, store, publishNext, changed, movedId, multi } = await setup();
    await publishNext();
    db.prepare("UPDATE articles SET lifecycle = 'takedown', title = 'Removed' WHERE id = ?").run(changed.id);
    await store.setClusterLifecycle(multi.id, "quarantined");
    db.prepare("DELETE FROM cluster_articles WHERE article_id = ?").run(movedId);
    db.prepare("DELETE FROM articles WHERE id = ?").run(movedId);
    await store.rollbackEditions(["ed_2"], "admin", T2);
    expect(await store.getStory(changed.id)).toMatchObject({ lifecycle: "takedown", title: "Removed" });
    expect((await store.getCluster(multi.id))!.lifecycle).toBe("quarantined");
    expect(await store.getStory(movedId)).toBeUndefined();
    expect((await store.getCluster(multi.id))!.articleIds).not.toContain(movedId);
  });

  it("keeps the last six editions", async () => {
    const { db, store, changed } = await setup();
    for (let i = 2; i <= 9; i++) await store.upsertStoriesAndClusters([{ ...changed, title: `Edition ${i}` }], [], { editionId: `ed_${i}`, createdAt: `2026-12-31T0${i}:00:00.000Z` });
    expect((await store.listEditions()).map((e) => e.editionId)).toEqual(["ed_9", "ed_8", "ed_7", "ed_6", "ed_5", "ed_4"]);
    expect(db.prepare("SELECT count(DISTINCT edition_id) AS n FROM read_model_edition_rows").get()).toEqual({ n: 6 });
  });

  it("saves every column an update can change", () => {
    const src = readFileSync(new URL("../src/d1.ts", import.meta.url), "utf8");
    const list = (name: string) => src.match(new RegExp(`const ${name} = "([^"]+)"`))![1].split(" ").sort();
    const updated = (table: string) => {
      const sql = src.slice(src.indexOf(`INSERT INTO ${table} (id,`));
      return [...sql.slice(sql.indexOf("DO UPDATE SET"), sql.search(/\n\s+WHERE/)).matchAll(/(\w+)=excluded\./g)].map((m) => m[1]).sort();
    };
    expect(list("STORY_UNDO_COLUMNS")).toEqual(updated("articles"));
    expect(list("CLUSTER_UNDO_COLUMNS")).toEqual(updated("story_clusters"));
  });

  it("undoes an edition saved before language and topics were kept, leaving those two alone", async () => {
    const { db, store, publishNext, changed } = await setup();
    const row = () => db.prepare("SELECT title, language, topics_json FROM articles WHERE id = ?").get(changed.id) as any;
    const before = row();
    await publishNext();
    db.exec("UPDATE read_model_edition_rows SET before_json = json_remove(before_json, '$.language', '$.topics_json') WHERE kind = 'story' AND before_json IS NOT NULL");
    await store.rollbackEditions(["ed_2"], "ops", T1);
    expect(row()).toEqual(before);
  });

  it("lets an admin roll back through the API, and stops updates until they are turned on again", async () => {
    const { DB, db, store, publishNext, changed } = await setup();
    const before = dump(db).stories.find((r: any) => r.id === changed.id);
    await publishNext();
    const admin = await makeApiKeyRecord({ agent: "ops", scopes: ["admin"] });
    const reader = await makeApiKeyRecord({ agent: "reader", scopes: ["stories:read"] });
    await store.saveApiKey(admin.record);
    await store.saveApiKey(reader.record);
    const app = createApp({ store, env: { ALLOW_ANON_READ: "1" }, rawDb: DB } as any);
    const call = async (method: string, path: string, key?: string, body?: unknown) => {
      const res = await app.request(path, { method, headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: res.status, body: (await res.json()) as any };
    };
    expect((await call("GET", "/api/v1/admin/editions")).status).toBe(401);
    expect((await call("POST", "/api/v1/admin/editions/ed_2/rollback", reader.plaintext)).status).toBe(403);
    expect((await call("POST", "/api/v1/admin/editions/nope/rollback", admin.plaintext)).status).toBe(404);
    expect((await call("GET", "/api/v1/admin/editions", admin.plaintext)).body).toMatchObject({ ingestionEnabled: true, editions: [{ editionId: "ed_2", rolledBackAt: null }, { editionId: "ed_1" }] });

    const done = await call("POST", "/api/v1/admin/editions/ed_2/rollback", admin.plaintext);
    expect(done).toMatchObject({ status: 200, body: { ok: true, rolledBack: ["ed_2"], ingestionEnabled: false } });
    expect(dump(db).stories.find((r: any) => r.id === changed.id)).toEqual(before);
    expect((await call("GET", "/api/v1/feed")).status).toBe(200);
    expect((await call("POST", "/api/v1/admin/editions/ed_2/rollback", admin.plaintext)).status).toBe(409);
    expect((await call("POST", "/api/v1/admin/kill", admin.plaintext, { ingestion: true })).body.killSwitches.ingestionEnabled).toBe(true);
  });
});
