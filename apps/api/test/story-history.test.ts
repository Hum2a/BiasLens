import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { assessEdit, findNames, findOmissions, linkHistoricalContext, ordinaryWords, versionSteps, SOURCE_REGISTRY_SEED, type Story } from "@biaslens/shared";
import { describe, expect, it } from "vitest";
import { D1Store } from "../src/d1";
import { createSandbox } from "../src/sandbox";
import { briefingMarkdown, renderBriefing, type Briefing } from "../src/source-page";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
const labels = (f: string) => JSON.parse(readFileSync(new URL(`../../../fixtures/labels/${f}.json`, import.meta.url), "utf8")).pairs as [string, string, string][];

function database() {
  const db = new DatabaseSync(":memory:");
  const dir = new URL("../../../migrations/", import.meta.url);
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) db.exec(readFileSync(new URL(f, dir), "utf8"));
  const prepare = (sql: string) => {
    let params: any[] = [];
    const stmt: any = {
      bind: (...a: any[]) => ((params = a), stmt),
      first: async () => db.prepare(sql).get(...params) ?? null,
      all: async () => ({ results: db.prepare(sql).all(...params), meta: {} }),
      run: async () => (/^\s*SELECT/i.test(sql) ? { results: db.prepare(sql).all(...params), meta: {} } : { results: [], meta: { changes: Number(db.prepare(sql).run(...params).changes) } }),
    };
    return stmt;
  };
  return new D1Store({ prepare, batch: async (l: any[]) => Promise.all(l.map((s) => s.run())) } as any, SOURCE_REGISTRY_SEED);
}

describe("headline changes (PRJ-5625)", () => {
  it("tells material from minor on labelled edits it was not tuned on", () => {
    const pairs = labels("headline-edits-unseen-2");
    expect(pairs.filter(([label, a, b]) => assessEdit(a, b).kind === label).length / pairs.length).toBeGreaterThanOrEqual(0.85);
  });

  it("keeps every replaced wording in the database, in both stores", async () => {
    const sample = await createSandbox();
    const story = (await sample.store.listStories()).find((s) => !s.duplicateOf)!;
    const save = (s: Partial<Story>, fetchedAt: string) => ({ ...story, clusterId: null, ...s, fetchedAt });
    for (const store of [database(), sample.store]) {
      const put = (s: Story) => store.upsertStoriesAndClusters([s], []);
      await put(save({ title: "Two killed in crash" }, "2027-01-01T06:00:00.000Z"));
      const start = (await store.listStoryVersions([story.id])).length;
      await put(save({ title: "Two killed in crash" }, "2027-01-01T13:00:00.000Z"));
      expect(await store.listStoryVersions([story.id])).toHaveLength(start);
      await put(save({ title: "Three killed in crash" }, "2027-01-01T20:00:00.000Z"));
      await put(save({ title: "Three killed in motorway crash" }, "2027-01-02T06:00:00.000Z"));
      const kept = (await store.listStoryVersions([story.id])).slice(start);
      expect(kept.map((v) => [v.title, v.replacedAt])).toEqual([["Two killed in crash", "2027-01-01T20:00:00.000Z"], ["Three killed in crash", "2027-01-02T06:00:00.000Z"]]);
      expect(versionSteps(kept, { title: "Three killed in motorway crash", excerpt: story.excerpt }).map((s) => s.kind)).toEqual(["material", "minor"]);
      await put(save({ title: "Removed", lifecycle: "takedown" }, "2027-01-02T13:00:00.000Z"));
      expect(await store.listStoryVersions([story.id])).toEqual([]);
    }
  });

  it("does not record a roll back as an edit", async () => {
    const story = (await (await createSandbox()).store.listStories())[0];
    const store = database();
    const put = (title: string, fetchedAt: string) => store.upsertStoriesAndClusters([{ ...story, clusterId: null, duplicateOf: null, title, fetchedAt }], []);
    await put("Old", "2027-01-01T06:00:00.000Z");
    await put("New", "2027-01-01T13:00:00.000Z");
    await put("Old", "2027-01-01T06:00:00.000Z");
    expect(await store.listStoryVersions([story.id])).toHaveLength(1);
  });
});

describe("names, omissions and related stories (PRJ-5949, PRJ-5953)", () => {
  it("does not take the first word of a headline for a name", () => {
    const ordinary = ordinaryWords(["Get ready", "how to get there", "Trump’s plan for Cuba"]);
    expect(findNames("Get set: Donald Trump’s Cuba plan", ordinary).map((n) => n.key)).toEqual(["trump", "cuba"]);
    expect(findNames("U.S. and Britain agree", ordinary).map((n) => n.text)).toEqual(["US", "UK"]);
  });

  const s = (sourceId: string, title: string, excerpt = "A long enough summary to judge what this outlet chose to say about it.") => ({ storyId: `${sourceId}-${title.length}`, sourceId, sourceName: sourceId, title, excerpt, url: `https://example.org/${sourceId}` });

  it("lists a name some use and others do not, and is open about doubt", () => {
    const items = findOmissions([s("a", "Minister Rubio backs strike"), s("b", "Rubio defends strike"), s("c", "Why Rubio wants a strike"), s("d", "Strike condemned by neighbours"), s("a", "Havana mourns"), s("b", "Crowds gather in Havana")]);
    expect(items.map((i) => [i.name, i.confidence, i.notMentionedBy.map((o) => o.sourceId)])).toEqual([
      ["Rubio", "clear", ["d"]],
      ["Havana", "less_certain", ["c", "d"]],
    ]);
    for (const i of items) for (const o of [...i.mentionedBy, ...i.notMentionedBy]) expect(o.url).toMatch(/^https:/);
    expect(findOmissions([s("a", "Rubio speaks"), s("a", "Rubio speaks again")])).toEqual([]);
  });

  it("links by shared names, not by ordinary capitalised words", () => {
    const at = (clusterId: string, headline: string, eventDate: string) => ({ clusterId, headline, excerpt: null, eventDate, topics: ["general"] });
    const target = at("t", "Poundstretcher nears administration", "2026-12-28");
    const links = linkHistoricalContext(target, [at("a", "Poundstretcher shuts 40 stores", "2026-12-30"), at("b", "Get ready: how to get cheap flights", "2026-12-28"), at("c", "Poundstretcher sales fall", "2026-12-20"), at("d", "MPs respond to Poundstretcher closures", "2026-12-30")], { includeWeak: false });
    expect(Object.fromEntries(links.map((l) => [l.toClusterId, l.label]))).toEqual({ a: "Follow-up", c: "Earlier report", d: "Reaction" });
  });

  it("does not list the same headline twice, or this story's own", () => {
    const at = (clusterId: string, headline: string) => ({ clusterId, headline, excerpt: null, eventDate: "2026-12-28", topics: ["general"] });
    const links = linkHistoricalContext(at("t", "Poundstretcher nears administration"), [at("a", "Poundstretcher nears administration!"), at("b", "Poundstretcher shuts 40 stores"), at("c", "Poundstretcher shuts 40 stores")]);
    expect(links.map((l) => l.toClusterId)).toEqual(["b"]);
  });
});

it("reads a story's reports in one query, however many there are", async () => {
  const sample = await createSandbox();
  const [stories, clusters] = [await sample.store.listStories(), await sample.store.listClusters()];
  const store = database();
  await store.upsertStoriesAndClusters(stories, clusters);
  const ids = stories.map((s) => s.id).reverse();
  let queries = 0;
  const db = (store as any).db;
  (store as any).db = { ...db, prepare: (sql: string) => (queries++, db.prepare(sql)) };
  expect((await store.getStories([...ids, "st_nothere"])).map((s) => s.id)).toEqual(ids);
  expect(queries).toBe(1);
});

describe("story pages and endpoints", () => {
  async function setup() {
    const sandbox = await createSandbox();
    const cluster = (await sandbox.store.listClusters()).find((c) => c.sourceIds.length > 1)!;
    return { ...sandbox, cluster, json: async (p: string) => (await (await sandbox.app.request(p)).json()) as any };
  }

  it("puts a material edit on the timeline and leaves a minor one off", async () => {
    const { store, cluster, json } = await setup();
    const story = (await store.getStory(cluster.representativeArticleId))!;
    const later = (h: number) => new Date(Date.parse(story.fetchedAt) + h * 3_600_000).toISOString();
    await store.upsertStoriesAndClusters([{ ...story, title: `${story.title} today`, fetchedAt: later(1) }], []);
    await store.upsertStoriesAndClusters([{ ...story, title: "Minister denies everything after 12 arrests", fetchedAt: later(2) }], []);
    const { coverage } = await json(`/api/v1/clusters/${cluster.id}/timeline`);
    expect(coverage.filter((e: any) => e.kind === "headline_edit").map((e: any) => [e.was, e.headline])).toEqual([[`${story.title} today`, "Minister denies everything after 12 arrests"]]);
    expect(coverage.find((e: any) => e.kind === "report" && e.storyId === story.id).headline).toBe(story.title);
    expect([...coverage].sort((a: any, b: any) => a.at.localeCompare(b.at)).map((e: any) => e.at)).toEqual(coverage.map((e: any) => e.at));
    const versions = await json(`/api/v1/stories/${story.id}/versions`);
    expect(versions.changes.map((c: any) => c.kind)).toEqual(["minor", "material"]);
  });

  it("gives related stories a page, never the same story", async () => {
    const { cluster, json } = await setup();
    for (const l of (await json(`/api/v1/clusters/${cluster.id}/related`)).links) {
      expect(l.toClusterId).not.toBe(cluster.id);
      expect(l.story.page).toBe(`/?cluster=${l.toClusterId}`);
      expect(l.story.headline).toBeTruthy();
    }
  });

  it("offers a briefing with links and times, and a clear page when the story is gone", async () => {
    const { app, cluster } = await setup();
    const html = await (await app.request(`/briefing/${cluster.id}`)).text();
    const text = await (await app.request(`/api/v1/clusters/${cluster.id}/briefing.md`)).text();
    for (const t of [html, text]) {
      expect(t).toContain("https://");
      expect(t).toContain(" UTC");
      expect(t).toContain("How to read this");
    }
    expect((await app.request("/briefing/cl_nothere")).status).toBe(404);
  });

  it("keeps hostile headlines from breaking the page or the Markdown", () => {
    const b: Briefing = { clusterId: "cl_x", headline: "A | B <script>", generatedAt: "2026-12-30T08:00:00.000Z", outletCount: 1, wording: { middle: 5, spread: 0 }, rows: [{ outlet: "X", headline: "[click](javascript:1) | <b>", url: "https://example.org/a_b?x=1|2", publishedAt: null, seenAt: "2026-12-30T07:00:00.000Z", wording: null }], changes: [] };
    expect(renderBriefing(b)).not.toMatch(/<script>|<b>/);
    const lines = briefingMarkdown(b).split("\n");
    const row = lines.find((l) => l.startsWith("| X"))!;
    expect(row.match(/(?<!\\)\|/g)).toHaveLength(5);
    expect(row).not.toMatch(/(?<!\\)\]\(javascript/);
    // The rules a Markdown linter checks: one title, no doubled blank lines, no trailing spaces, one newline at the end.
    expect(lines.filter((l) => l.startsWith("# "))).toHaveLength(1);
    expect(briefingMarkdown(b)).not.toMatch(/\n\n\n| \n|\n\n$/);
  });
});

describe("related stories that only share a country", () => {
  it("needs more than the country", () => {
    const at = "2026-12-30T10:00:00.000Z";
    const snow = { clusterId: "a", headline: "Where heavy snow will hit the UK on Monday", topics: ["emergencies"], eventDate: at };
    const steel = { clusterId: "b", headline: "Steel firms press UK ministers for cash", excerpt: "It is five years since the pledge", eventDate: "2026-12-28T10:00:00.000Z" };
    const more = { clusterId: "c", headline: "Heavy snow closes schools across the UK", topics: ["emergencies"], eventDate: "2026-12-31T10:00:00.000Z" };
    expect(linkHistoricalContext(snow, [steel, more], { includeWeak: false }).map((l) => l.toClusterId)).toEqual(["c"]);
  });
});
