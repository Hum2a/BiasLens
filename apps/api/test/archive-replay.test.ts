import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { SOURCE_REGISTRY_SEED, type SourceRegistry } from "@biaslens/shared";
import { SafeFetcher } from "@biaslens/ingestion";
import { createApp } from "../src/app";
import { MemoryRawArchiveBucket } from "../src/archive";
import { makeApiKeyRecord } from "../src/auth";
import { D1Store, type D1Like } from "../src/d1";
import { runIngestion } from "../src/ingest";
import { MemoryStore, type Store } from "../src/store";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
const root = new URL("../../../", import.meta.url);
const NOW = new Date("2026-12-28T12:30:00Z");
const bbc = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;
const guardian = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "guardian-world-rss")!;
const bodies: Record<string, string> = {
  [bbc.url]: readFileSync(new URL("fixtures/rss/bbc-world.xml", root), "utf8"),
  [guardian.url]: readFileSync(new URL("fixtures/rss/guardian-atom.xml", root), "utf8"),
};
const day = { from: "2026-12-28T00:00:00Z", to: "2026-12-29T00:00:00Z" };

function sqliteStore() {
  const db = new DatabaseSync(":memory:");
  const dir = new URL("migrations/", root);
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) db.exec(readFileSync(new URL(f, dir), "utf8"));
  const wrap = (sql: string, args: unknown[] = []): any => ({
    bind: (...v: unknown[]) => wrap(sql, v),
    all: async () => ({ results: db.prepare(sql).all(...(args as never[])) }),
    first: async () => db.prepare(sql).get(...(args as never[])) ?? null,
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...(args as never[])).changes) } }),
  });
  return { store: new D1Store({ prepare: (sql: string) => wrap(sql) } as unknown as D1Like, SOURCE_REGISTRY_SEED), db };
}

async function setup(store: Store = new MemoryStore()) {
  const bucket = new MemoryRawArchiveBucket();
  let feeds = [bbc, guardian];
  const registry = { ...SOURCE_REGISTRY_SEED, feeds } as SourceRegistry;
  const fetched: string[] = [];
  const fetcher = new SafeFetcher({
    perHostMinIntervalMs: 0,
    retries: 0,
    fetchImpl: async (url: string) => {
      fetched.push(url);
      if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /\n", { status: 200, headers: { "content-type": "text/plain" } });
      return bodies[url] ? new Response(bodies[url], { status: 200, headers: { "content-type": "application/rss+xml" } }) : new Response("", { status: 404 });
    },
  });
  await runIngestion({ store, registry, env: {}, now: () => NOW, fetcher, forceAll: true, archiveBucket: bucket });
  const adminKey = ["bl_live", "admin", "replay", "0001"].join("_");
  const readerKey = ["bl_live", "reader", "replay", "0002"].join("_");
  const admin = await makeApiKeyRecord({ agent: "ops", scopes: ["admin", "stories:read"], key: adminKey });
  const reader = await makeApiKeyRecord({ agent: "reader", scopes: ["stories:read"], key: readerKey });
  await store.saveApiKey(admin.record);
  await store.saveApiKey(reader.record);
  let now = NOW;
  const app = createApp({ store, registry, now: () => now, archiveBucket: bucket, env: { RATE_LIMIT_DISABLED: "1" } } as never);
  const replay = async (body: unknown, key: string | null = adminKey) => {
    const r = await app.request("/api/v1/admin/archive/replay", { method: "POST", headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) }, body: JSON.stringify(body) });
    return { status: r.status, body: (await r.json()) as any };
  };
  return { store, bucket, registry, replay, fetched, reader: readerKey, setNow: (d: string) => (now = new Date(d)) };
}

/** As if the story had been stored under older rules. */
async function age(store: Store, id: string) {
  const s = (await store.getStory(id))!;
  await store.applyReplay([{ ...s, topics: ["sport"], topicLabels: { version: "topics-v0", labels: [] } as never }]);
  return s;
}

describe.each([["memory", () => new MemoryStore() as Store], ["D1", () => sqliteStore().store as Store]])("replay from kept feed copies (PRJ-6083), %s", (_name, make) => {
  it("rebuilds a whole day exactly, without contacting any outlet", async () => {
    const { store, replay, fetched } = await setup(make());
    const asked = fetched.length;
    const stories = (await store.listStories()).length;
    const { status, body } = await replay({ ...day, step: "compare" });
    expect(status).toBe(200);
    expect(stories).toBeGreaterThan(10);
    expect(body.comparison).toMatchObject({ unchanged: stories, changed: 0, removed: 0, notStored: 0, otherCopy: 0, unreadable: [], changes: [] });
    expect(fetched).toHaveLength(asked);
  });

  it("shows the cost first, then the changes, then saves only those and records it", async () => {
    const { store, replay } = await setup(make());
    const first = (await store.listStories())[0];
    const before = await age(store, first.id);

    const plan = (await replay(day)).body;
    expect(plan).toMatchObject({ step: "estimate", estimate: { copiesRead: 2, storiesCompared: (await store.listStories()).length, aiCalls: 0, aiCostUsd: 0 } });
    expect(plan.estimate.bytesRead).toBe(Buffer.byteLength(bodies[bbc.url]) + Buffer.byteLength(bodies[guardian.url]));
    expect(plan.comparison).toBeUndefined();

    const { comparison } = (await replay({ ...day, step: "compare" })).body;
    expect(comparison).toMatchObject({ changed: 1, changes: [{ storyId: first.id, fields: ["topics", "topicLabels"], before: { topics: ["sport"] }, after: { topics: before.topics } }] });
    expect(comparison.versions.before["topics-v0"]).toBe(1);
    expect(comparison.versions.after["topics-v0"]).toBeUndefined();
    expect((await store.getStory(first.id))!.topics).toEqual(["sport"]);

    expect((await replay({ ...day, step: "promote" })).status).toBe(400);
    expect((await replay({ ...day, step: "promote", reason: "New topic rules", comparisonId: `rpl_${"0".repeat(20)}` })).status).toBe(409);
    expect((await store.getStory(first.id))!.topics).toEqual(["sport"]);

    const done = await replay({ ...day, step: "promote", reason: "New topic rules", comparisonId: comparison.comparisonId });
    expect(done).toMatchObject({ status: 200, body: { saved: 1 } });
    const after = (await store.getStory(first.id))!;
    expect(after.topics).toEqual(before.topics);
    expect(after.scores).toEqual(before.scores);
    expect(after.clusterId).toBe(before.clusterId);
    const audit = (await store.listAuditEventsByActions(["archive.replay"], 10)) as any[];
    expect(audit).toMatchObject([{ actor: "ops", targetId: comparison.comparisonId, meta: { reason: "New topic rules", saved: 1, storyIds: [first.id], versions: { before: { "topics-v0": 1 } } } }]);
    expect((await replay({ ...day, step: "compare" })).body.comparison.changed).toBe(0);
  });

  it("never touches a removed story, even one removed after the comparison", async () => {
    const { store, replay } = await setup(make());
    const [a, b] = (await store.listStories()).filter((s) => s.clusterId);
    await age(store, a.id);
    await age(store, b.id);
    const { comparison } = (await replay({ ...day, step: "compare" })).body;
    expect(comparison.changed).toBe(2);
    await store.setClusterLifecycle!(a.clusterId!, "takedown");
    const again = (await replay({ ...day, step: "promote", reason: "New topic rules", comparisonId: comparison.comparisonId }));
    expect(again.status).toBe(409);
    const now = (await replay({ ...day, step: "compare" })).body.comparison;
    expect(now.removed).toBeGreaterThan(0);
    expect(now.changes.map((c: any) => c.storyId)).not.toContain(a.id);
    // The save itself refuses too.
    const hidden = (await store.getStories([a.id]))[0];
    if (hidden && hidden.lifecycle === "takedown") expect(await store.applyReplay([hidden])).toBe(0);
  });
});

describe("what a replay leaves out (PRJ-6083)", () => {
  it("needs an admin key and a sensible window", async () => {
    const { replay, reader } = await setup();
    expect((await replay(day, null)).status).toBe(401);
    expect((await replay(day, reader)).status).toBe(403);
    expect((await replay({ from: day.to, to: day.from })).status).toBe(400);
    expect((await replay({ ...day, everything: true })).status).toBe(400);
  });

  it("filters by outlet and time, and skips expired copies", async () => {
    const { replay, setNow } = await setup();
    expect((await replay({ ...day, sourceId: bbc.sourceId })).body.copies).toMatchObject([{ feedId: bbc.id, stories: 8 }]);
    expect((await replay({ from: "2026-12-29T00:00:00Z", to: "2026-12-30T00:00:00Z" })).body.copies).toEqual([]);
    expect((await replay({ ...day, limit: 1 })).body.leftOut).toEqual([{ reason: "over_the_limit_for_one_run", copies: 1 }]);
    setNow("2027-02-01T00:00:00Z");
    expect((await replay(day)).body).toMatchObject({ copies: [], leftOut: [{ reason: "copy_expired", copies: 2 }] });
  });

  it("skips an outlet that is switched off or whose terms forbid it", async () => {
    const { store, registry } = await setup();
    const { planReplay } = await import("../src/replay");
    const plan = async (change: object) => (await planReplay({ store, now: NOW, request: day, registry: { ...registry, feeds: [{ ...bbc, ...change }, guardian] } as SourceRegistry })).plan;
    expect((await plan({ licenceStatus: "terms_forbid" })).copies.map((c) => c.feedId)).toEqual([guardian.id]);
    expect((await plan({ enabled: false })).leftOut).toEqual([{ reason: "feed_disabled", copies: 1 }]);
  });

  it("does not add back a story that was deleted, and reports a copy that is gone", async () => {
    const { store, bucket, replay } = await setup();
    const s = (await store.listStories()).find((x) => x.sourceId === bbc.sourceId)!;
    await store.deleteStory(s.id);
    expect((await replay({ ...day, step: "compare", sourceId: bbc.sourceId })).body.comparison).toMatchObject({ notStored: 1, unchanged: 7, changed: 0 });
    for (const r of await store.listRawArchive()) await bucket.delete(r.r2Key);
    expect((await replay({ ...day, step: "compare" })).body.comparison.unreadable).toHaveLength(2);
  });
});

it("saves the new topics when an outlet edits its headline", async () => {
  const { store } = await setup(sqliteStore().store);
  const s = (await store.listStories())[0];
  const cluster = (await store.getCluster(s.clusterId!))!;
  await store.upsertStoriesAndClusters([{ ...s, title: "A different headline", contentHash: "changed", topics: ["science"], language: "fr" }], [cluster]);
  expect(await store.getStory(s.id)).toMatchObject({ topics: ["science"], language: "fr" });
});
