import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { pairKeyFor, SOURCE_REGISTRY_SEED } from "@biaslens/shared";
import { CLUSTERING_VERSION, evaluateSameEvent, mergeCandidates, runPipeline, SAME_EVENT_FLOOR, type SameEventGold } from "@biaslens/core";
import { D1Store, type D1Like } from "../src/d1";
import { createSandbox } from "../src/sandbox";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
const root = new URL("../../../", import.meta.url);
const NOW = new Date("2026-12-28T12:30:00.000Z");

const feedOf = (id: string) => SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === id)!;
const report = (feedId: string, slug: string, title: string, excerpt: string, publishedAt = "2026-12-28T10:00:00Z") => {
  const feed = feedOf(feedId);
  return { feed, publisher: SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === feed.sourceId), item: { title, url: `https://example.org/${feedId}/${slug}`, excerpt, publishedAt, guid: slug } };
};
const first = report("bbc-news-world-rss", "ferry", "Ferry sinks off Zanzibar with 40 aboard", "Rescuers are searching for passengers after a ferry sank off Zanzibar.");
const later = report("guardian-world-rss", "ferry-2", "Zanzibar ferry sinks: rescuers search for passengers", "A ferry carrying 40 passengers sank off Zanzibar and rescuers are searching.", "2026-12-28T11:30:00Z");
const other = report("guardian-world-rss", "museum", "Lisbon museum returns stolen tapestry", "A museum in Lisbon has handed back a tapestry stolen in 1974.");
const run = (items: ReturnType<typeof report>[], recent?: any[]) => runPipeline(items, { now: NOW, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds, recent });

function database() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  const dir = new URL("migrations/", root);
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) db.exec(readFileSync(new URL(f, dir), "utf8"));
  const d1: D1Like = {
    prepare(query: string) {
      let params: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) { params = args; return stmt; },
        async first<T = unknown>() { return (db.prepare(query).get(...(params as never[])) ?? null) as T | null; },
        async all<T = unknown>() { return { results: db.prepare(query).all(...(params as never[])) as T[] }; },
        async run() { return { success: true, meta: { changes: Number(db.prepare(query).run(...(params as never[])).changes) } }; },
      };
      return stmt;
    },
    async batch(statements) { const out: unknown[] = []; for (const s of statements) out.push(await s.run()); return out; },
  };
  return { db, store: new D1Store(d1, SOURCE_REGISTRY_SEED) };
}

describe("suggested merges (PRJ-5631)", () => {
  const gold = JSON.parse(readFileSync(new URL("fixtures/evals/same-event-gold.json", root), "utf8")) as SameEventGold;
  it("improve grouping on the tuning headlines, do no harm on the check set and add no unrelated pairs", () => {
    for (const set of ["tuning", "check"] as const) {
      const before = evaluateSameEvent(gold.sets[set]);
      const after = evaluateSameEvent(gold.sets[set], { repair: true });
      if (set === "tuning") expect(after.f1).toBeGreaterThan(before.f1 + 0.05);
      else expect(after.f1).toBeGreaterThanOrEqual(before.f1);
      expect(after.unrelated, set).toBe(before.unrelated);
    }
  }, 40_000);

  it("never offer a pair a reviewer kept apart", () => {
    const at = NOW.toISOString();
    const story = (id: string, title: string, excerpt: string) => ({ id, clusterId: `cl_${id}`, title, excerpt, publishedAt: at, fetchedAt: at });
    const pair = [story("b", first.item.title, first.item.excerpt), story("a", later.item.title, later.item.excerpt), story("c", other.item.title, other.item.excerpt)];
    expect(mergeCandidates(pair, { now: NOW }).map((m) => [...m.clusterIds].sort())).toEqual([["cl_a", "cl_b"]]);
    expect(mergeCandidates(pair, { now: NOW, apart: new Set([pairKeyFor("cl_b", "cl_a")]) })).toEqual([]);
  });
});

describe("same-event grouping (PRJ-6079)", () => {
  it("stays above the floor on hand-labelled headlines", () => {
    const gold = JSON.parse(readFileSync(new URL("fixtures/evals/same-event-gold.json", root), "utf8")) as SameEventGold;
    for (const set of ["tuning", "check"] as const) {
      const r = evaluateSameEvent(gold.sets[set]);
      expect(r.precision, `${set} precision`).toBeGreaterThanOrEqual(SAME_EVENT_FLOOR[set].precision);
      expect(r.recall, `${set} recall`).toBeGreaterThanOrEqual(SAME_EVENT_FLOOR[set].recall);
      expect(r.unrelated, `${set} unrelated pairs`).toBeLessThanOrEqual(SAME_EVENT_FLOOR[set].unrelated);
    }
  }, 30_000);

  it("adds a later report to the group from an earlier update", () => {
    const before = run([first, other]);
    const ferry = before.stories.find((s) => s.title.startsWith("Ferry"))!;
    const after = run([later], before.stories);
    expect(after.stories.map((s) => s.clusterId)).toEqual([ferry.clusterId]);
    expect(after.clusters).toHaveLength(1);
    expect([...after.clusters[0].articleIds].sort()).toEqual([ferry.id, after.stories[0].id].sort());
    expect(after.clusters[0].grouping).toMatchObject({ version: CLUSTERING_VERSION, weakest: { fit: expect.any(Number) } });
  });

  it("leaves stored groups alone, including ones a person changed", () => {
    const before = run([first, later]);
    expect(new Set(before.stories.map((s) => s.clusterId)).size).toBe(1);
    const split = before.stories.map((s, i) => ({ ...s, clusterId: `cl_person_${i}` }));
    expect(run([first, later], split).stories.map((s) => s.clusterId).sort()).toEqual(["cl_person_0", "cl_person_1"]);
    const unlike = run([first, other]).stories.map((s) => ({ ...s, clusterId: "cl_merged" }));
    expect(run([first, other], unlike).stories.map((s) => s.clusterId)).toEqual(["cl_merged", "cl_merged"]);
  });

  it("stores the fit and returns whole recent groups", async () => {
    const { store } = database();
    const res = run([first, later, other]);
    await store.upsertStoriesAndClusters(res.stories, res.clusters);
    const ferry = res.clusters.find((c) => c.articleIds.length === 2)!;
    expect((await store.getCluster(ferry.id))!.grouping).toEqual(ferry.grouping);
    // Only the later report is newer than this, but its group comes back whole.
    const recent = await store.listStoriesInRecentGroups("2026-12-28T11:00:00.000Z");
    expect(recent.map((s) => s.id).sort()).toEqual([...ferry.articleIds].sort());
  });
});

describe("one claim covers the event (PRJ-5871)", () => {
  const setup = async () => {
    const sandbox = await createSandbox();
    const clusters = await sandbox.store.listClusters();
    const shared = clusters.find((c) => c.articleIds.length > 1 && (c.scores?.risk ?? 0) < 60)!;
    return { ...sandbox, shared, a: shared.articleIds[0], b: shared.articleIds[1] };
  };

  it("stops another agent claiming a second report, until the claim ends", async () => {
    const { req, keys, a, b } = await setup();
    const claim = (id: string, key: string) => req("POST", `/api/v1/stories/${id}/claim`, { key, body: { intent: "meme" } });
    const held = await claim(a, keys.agent);
    expect(held.status).toBe(200);
    expect(await claim(b, keys.agent)).toMatchObject({ status: 200, json: { claimId: held.json.claimId, reused: true, coveredBy: a } });
    const blocked = await claim(b, keys.other);
    expect(blocked).toMatchObject({ status: 409, json: { code: "CLAIM_CONFLICT", coveredBy: a } });
    await req("POST", `/api/v1/claims/${held.json.claimId}/release`, { key: keys.agent });
    expect((await claim(b, keys.other)).status).toBe(200);
  });

  it("does not offer an event that is claimed or already made into a meme", async () => {
    const { req, keys, store } = await setup();
    const now = "2026-12-28T12:00:00.000Z";
    const pick = async () => (await req("POST", "/api/v1/pick", { key: keys.other, body: { preset: "meme-hunt" } })).json;
    const one = await pick();
    const id = one.story?.id ?? one.storyId;
    expect(id).toBeTruthy();
    const story = (await store.getStory(id))!;
    const base = { claimId: "clm_x", storyId: "st_other_report", clusterId: story.clusterId!, agent: "someone-else", intent: "meme", createdAt: now, expiresAt: "2026-12-28T14:00:00.000Z" };
    await store.saveClaim({ ...base, status: "active" } as any);
    const two = await pick();
    expect(two.story?.id ?? two.storyId).not.toBe(id);
    await store.updateClaim({ ...base, status: "converted" } as any);
    const three = await pick();
    expect(three.story?.id ?? three.storyId).not.toBe(id);
  });

  it("holds one active claim per event in the database, and moves it when stories move", async () => {
    const { store } = database();
    const res = run([first, later, other]);
    await store.upsertStoriesAndClusters(res.stories, res.clusters);
    const ferry = res.clusters.find((c) => c.articleIds.length === 2)!;
    const claim = (n: number, storyId: string) => ({ claimId: `clm_${n}`, storyId, clusterId: ferry.id, agent: `agent-${n}`, intent: "meme", status: "active", createdAt: NOW.toISOString(), expiresAt: "2026-12-28T14:00:00.000Z" }) as any;
    await store.saveClaim(claim(1, ferry.articleIds[0]));
    await expect(store.saveClaim(claim(2, ferry.articleIds[1]))).rejects.toThrow();
    expect((await store.getActiveClaimForStory(ferry.articleIds[1], ferry.id))?.claimId).toBe("clm_1");
    const elsewhere = res.clusters.find((c) => c.id !== ferry.id)!.id;
    await store.moveActiveClaims([ferry.articleIds[0]], elsewhere);
    expect(await store.getActiveClaimForStory(ferry.articleIds[1], ferry.id)).toBeUndefined();
    expect((await store.getActiveClaimForStory(ferry.articleIds[0], elsewhere))?.claimId).toBe("clm_1");
  });
});

describe("fixing a wrong group", () => {
  it("lists doubtful groups, splits a story out, and a merge puts it back", async () => {
    const { req, keys, store } = await createSandbox();
    expect((await req("GET", "/api/v1/admin/clusters/doubtful", { key: keys.agent })).status).toBe(403);
    const list = await req("GET", "/api/v1/admin/clusters/doubtful?limit=5", { key: keys.admin });
    expect(list.status).toBe(200);
    const fits = list.json.items.map((i: any) => i.fit);
    expect(fits).toEqual([...fits].sort((x, y) => x - y));
    const { clusterId, weakest } = list.json.items[0];
    const before = (await store.getCluster(clusterId))!.articleIds;
    const split = (body: unknown, key: string = keys.admin) => req("POST", `/api/v1/admin/clusters/${clusterId}/split`, { key, body });
    expect((await split({ storyIds: [weakest.storyId], reason: "Different event" }, keys.agent)).status).toBe(403);
    expect((await split({ storyIds: [weakest.storyId] })).status).toBe(400);
    expect((await split({ storyIds: ["st_missing"], reason: "Different event" })).status).toBe(400);
    expect((await split({ storyIds: before, reason: "Different event" })).status).toBe(400);

    await req("POST", `/api/v1/stories/${weakest.storyId}/claim`, { key: keys.agent, body: { intent: "meme" } });
    const done = await split({ storyIds: [weakest.storyId], reason: "Different event" });
    expect(done.status).toBe(200);
    expect((await store.getCluster(done.json.newClusterId))!.articleIds).toEqual([weakest.storyId]);
    expect((await store.getCluster(clusterId))!.articleIds).not.toContain(weakest.storyId);
    expect((await store.getActiveClaimForStory("st_none", done.json.newClusterId))?.storyId).toBe(weakest.storyId);
    const audit = await req("GET", "/api/v1/admin/audit?action=cluster.split", { key: keys.admin });
    expect(audit.json.items[0].meta).toMatchObject({ newClusterId: done.json.newClusterId, reason: "Different event" });

    const undo = await req("POST", done.json.undo.path, { key: keys.admin, body: { ...done.json.undo.body, reason: "Same event after all" } });
    expect(undo.status).toBe(200);
    expect([...(await store.getCluster(clusterId))!.articleIds].sort()).toEqual([...before].sort());
  });
});
