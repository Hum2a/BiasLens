import { describe, expect, it } from "vitest";
import { createSandbox } from "../src/sandbox";

describe("GET /api/v1/clusters/:id/evidence (PRJ-6003)", () => {
  it("gives links, rule versions and signals, and keeps a revoked change in the history without naming anyone", async () => {
    const { req, store, keys } = await createSandbox();
    const cluster = (await store.listClusters()).find((c) => new Set(c.sourceIds).size > 1)!;
    const path = `/api/v1/clusters/${cluster.id}/evidence`;
    const first = (await req("GET", path)).json;
    expect(first.history).toEqual([]);
    expect(first.grouping.items.length).toBeGreaterThan(1);
    for (const g of first.grouping.items) {
      expect(g.url).toMatch(/^https?:/);
      expect(g.closest.storyId).not.toBe(g.storyId);
      expect(g.sharedNames.length + g.sharedWords.length).toBeGreaterThan(0);
    }
    // Words are shown as written, not in the trimmed form used for matching.
    const text = first.grouping.items.map((g: any) => g.headline).join(" ").toLowerCase() + " " + (await store.listStories()).map((s) => s.excerpt ?? "").join(" ").toLowerCase();
    for (const w of first.grouping.items.flatMap((g: any) => g.sharedWords)) expect(text).toContain(w);
    expect(first.grouping.rule).toBeTruthy();
    expect(first.grouping.keptApart).toEqual([]);

    // A group that was not joined to a look-alike names it and says why (PRJ-5632).
    const other = (await store.listClusters()).find((c) => c.id !== cluster.id)!;
    const keptApart = [{ clusterId: other.id, storyId: first.storyId, rule: "storm_name" as const, ours: ["Bram"], theirs: ["Chandra"] }, { clusterId: "cl_gone", storyId: first.storyId, rule: "age" as const, ours: [], theirs: [] }];
    await store.upsertStoriesAndClusters([], [{ ...cluster, grouping: { version: "same-event-v3", cohesion: null, weakest: null, keptApart } }]);
    expect((await req("GET", path)).json.grouping.keptApart).toMatchObject([{ clusterId: other.id, rule: "storm_name", ours: ["Bram"], theirs: ["Chandra"], headline: other.representativeHeadline }]);
    expect(first.scores.rule).toBeTruthy();

    const made = await req("POST", "/api/v1/admin/overrides", { key: keys.admin, body: { targetType: "topics", storyId: first.storyId, value: ["culture"], reason: "Wrong topic in the feed" } });
    expect(made.status, made.text).toBe(201);
    const id = made.json.overrideId ?? made.json.override?.overrideId;
    await req("POST", `/api/v1/admin/overrides/${id}/revoke`, { key: keys.admin, body: { reason: "It was right after all" } });
    // A new address, so the answer is not a cached one.
    const after = await req("GET", `/api/v1/clusters/${first.storyId}/evidence`);
    expect(after.json.history).toMatchObject([{ by: "person", what: "Changed the topics", reason: "Wrong topic in the feed", state: "revoked" }]);
    expect(after.text).not.toContain('"author"');
  });

  it("scores how varied the reports are and states settled evidence, here and in the bundle (PRJ-6195)", async () => {
    const { req, store } = await createSandbox();
    const cluster = (await store.listClusters()).find((c) => new Set(c.sourceIds).size > 1)!;
    const { variety } = (await req("GET", `/api/v1/clusters/${cluster.id}/evidence`)).json;
    expect(variety).toMatchObject({ version: "story-angles-v1", settled: null });
    expect(variety.score).toBeGreaterThanOrEqual(0);
    const story = (await store.getStory(cluster.articleIds[0]!))!;
    await store.upsertStoriesAndClusters([{ ...story, title: "Report ties floods to climate change" }], []);
    const bundle = (await req("GET", `/api/v1/clusters/${cluster.id}/bundle`)).json;
    expect(bundle.variety.settled).toMatchObject({ topic: "climate change", source: "NASA" });
    expect(bundle.viewpointDiversity).toMatchObject({ mode: "consensus", balanceGap: false });
  });

  it("answers 404 for an unknown story", async () => {
    expect((await (await createSandbox()).req("GET", "/api/v1/clusters/cl_nothere00/evidence")).status).toBe(404);
  });
});
