import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { checkPicture, picturesOf, readPicture, runPipeline } from "@biaslens/core";
import { SOURCE_REGISTRY_SEED, type Story } from "@biaslens/shared";
import { D1Store, type D1Like } from "../src/d1";
import { createSandbox } from "../src/sandbox";

const set = JSON.parse(readFileSync(new URL("../../../fixtures/evals/picture-dates.json", import.meta.url), "utf8"));
const now = new Date(set.now);
const feed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;
const story = (n: number, address: string | null, publishedAt: string, title = `Story number ${n} about something else`): Story =>
  runPipeline([{ feed, item: { url: `https://example.com/${n}`, title, excerpt: "", publishedAt, categories: [], ...(address ? { image: { url: address, source: "media_thumbnail", altText: null } } : {}) } as never }], { now, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds }).stories[0];

describe("dates of feed pictures (PRJ-5665)", () => {
  it.each(set.cases as { why: string; address: string; publishedAt: string; expected: { uploadedAt: string | null; status: string } }[])("$why", ({ address, publishedAt, expected }) => {
    const s = story(1, address, publishedAt);
    expect(s.provenance?.picture?.uploadedAt?.slice(0, 10) ?? null).toBe(expected.uploadedAt);
    expect(checkPicture(s, undefined, new Set()).status).toBe(expected.status);
  });

  it("knows the same picture in another size, and never keeps its address", () => {
    const print = (a: string) => readPicture(a, now)!.fingerprint;
    for (const [a, b] of set.samePicture) expect(print(a), a).toBe(print(b));
    for (const [a, b] of set.differentPictures) expect(print(a), a).not.toBe(print(b));
    expect(JSON.stringify(story(1, set.cases[3].address, set.now))).not.toContain("static.example");
    expect(readPicture("not an address", now)).toBeNull();
  });

  it("says unknown, never verified, when there is nothing to go on", () => {
    const none = checkPicture(story(1, null, set.now), undefined, new Set());
    expect(none).toMatchObject({ status: "unknown", uploadedAt: null, firstSeen: null, embeddedData: "not_read" });
    for (const c of set.cases) expect(JSON.stringify(checkPicture(story(1, c.address, c.publishedAt), undefined, new Set()))).not.toMatch(/verified|authentic|genuine/i);
  });

  it("points to the first story with the same picture, unless both are about the same event", () => {
    const address = "https://img.example/media/river.jpg";
    const old = story(1, address, "2026-12-20T08:00:00.000Z");
    const later = story(2, address, "2026-12-30T08:00:00.000Z");
    const [first] = picturesOf([later, old]);
    expect(first.storyId).toBe(old.id);
    expect(checkPicture(later, first, new Set([later.id]))).toMatchObject({ status: "seen_before", firstSeen: { storyId: old.id, publishedAt: "2026-12-20T08:00:00.000Z" } });
    expect(checkPicture(later, first, new Set([later.id, old.id])).status).toBe("unknown");
    expect(checkPicture(old, first, new Set()).status).toBe("unknown");
    expect(checkPicture(story(3, address, "2026-12-20T10:00:00.000Z"), first, new Set()).status).toBe("unknown");
  });

  it("keeps the first sighting in D1, however often updates run", async () => {
    const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
    const db = new DatabaseSync(":memory:");
    const dir = new URL("../../../migrations/", import.meta.url);
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) db.exec(readFileSync(new URL(f, dir), "utf8"));
    const d1: D1Like = {
      prepare(query: string) {
        let p: unknown[] = [];
        const stmt = {
          bind(...a: unknown[]) { p = a; return stmt; },
          async first<T>() { return (db.prepare(query).get(...(p as never[])) ?? null) as T | null; },
          async all<T>() { return { results: db.prepare(query).all(...(p as never[])) as T[] }; },
          async run() { return { success: true, meta: { changes: Number(db.prepare(query).run(...(p as never[])).changes) } }; },
        };
        return stmt;
      },
      async batch(all) { return Promise.all((all as any[]).map((s) => s.run())); },
    };
    const store = new D1Store(d1, SOURCE_REGISTRY_SEED);
    const address = "https://img.example/media/river.jpg";
    const old = story(1, address, "2026-12-20T08:00:00.000Z");
    const later = story(2, address, "2026-12-30T08:00:00.000Z");
    await store.upsertStoriesAndClusters([later, old], []);
    await store.upsertStoriesAndClusters([later], []);
    const { fingerprint } = later.provenance!.picture!;
    expect(await store.listPicturesFirstSeen([fingerprint, "other"])).toEqual([{ fingerprint, storyId: old.id, sourceId: old.sourceId, publishedAt: old.publishedAt }]);
    expect((await store.getStory(later.id))?.provenance?.picture).toEqual(later.provenance!.picture);
  });

  it("appears in the evidence pack and story bundle, and cannot break either", async () => {
    const { req, store } = await createSandbox();
    const [any] = await store.listStories();
    const old = { ...story(1, "https://img.example/2025/01/05/mine.jpg", "2026-12-28T08:00:00.000Z"), id: any.id, clusterId: any.clusterId };
    await store.upsertStoriesAndClusters([{ ...any, publishedAt: old.publishedAt, provenance: old.provenance }], []);
    const pack = await req("GET", `/api/v1/stories/${any.id}/evidence-pack`);
    expect(pack.json.picture).toMatchObject({ version: "picture-dates-v1", status: "older_than_story", daysBeforeStory: 722 });
    const bundle = async () => (await req("GET", `/api/v1/clusters/${any.clusterId}/bundle`)).json.pictures;
    const pictures = await bundle();
    expect(pictures.flagged.map((p: any) => p.storyId)).toEqual([any.id]);
    expect(pictures.checked).toBeGreaterThan(0);
    store.listPicturesFirstSeen = async () => { throw new Error("no such table"); };
    expect((await bundle()).flagged).toHaveLength(1);
  });
});
