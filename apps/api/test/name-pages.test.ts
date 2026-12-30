import { describe, expect, it } from "vitest";
import { createSandbox } from "../src/sandbox";

async function setup(env: Record<string, string> = {}) {
  const { store, app } = await createSandbox({ env });
  const stories = (await store.listStories()).filter((s) => !s.duplicateOf && s.clusterId && (s.lifecycle === "active" || s.lifecycle === "ingested"));
  const sources = [...new Set(stories.map((s) => s.sourceId))];
  const bySource = (n: number, i: number) => stories.filter((s) => s.sourceId === sources[n])[i]!;
  const write = (s: (typeof stories)[number], title: string) => store.upsertStoriesAndClusters([{ ...s, title, excerpt: null }], []);
  const picked = [bySource(0, 0), bySource(1, 0), bySource(2, 0)];
  for (const s of picked) await write(s, "Voters cheer Ruth Quillfeather in Zanzibar");
  const other = stories.filter((s) => !picked.includes(s)).filter((s, i, all) => all.findIndex((x) => x.sourceId === s.sourceId) === i).slice(0, 3);
  for (const s of other) await write(s, "Fans welcome David Quillfeather after match");
  const get = async (path: string) => {
    const r = await app.request(`/api/v1/names${path}`);
    return { status: r.status, body: (await r.json()) as any };
  };
  return { store, picked, get };
}

describe("name pages (PRJ-5987)", () => {
  it("gives the coverage of one name and names the people it could be confused with", async () => {
    const { get, picked } = await setup();
    const { body } = await get("/ruth-quillfeather");
    expect(body).toMatchObject({ status: "found", name: "Ruth Quillfeather", reports: 3, outlets: 3 });
    expect(body.notThese.map((n: any) => n.slug)).toEqual(["david-quillfeather"]);
    expect(body.related.map((n: any) => n.slug)).toContain("zanzibar");
    expect(new Set(body.groups.map((g: any) => g.clusterId))).toEqual(new Set(picked.map((s) => s.clusterId)));
    expect(body.days.reduce((n: number, d: any) => n + d.reports, 0)).toBe(3);
  });

  it("says which outlets' headlines put the name in a good or bad light, and why (PRJ-5682)", async () => {
    const { store, picked, get } = await setup();
    const titles = ["Mayor slams Ruth Quillfeather over budget", "Ruth Quillfeather wins top science prize", "Ruth Quillfeather speaks in Zanzibar"];
    await store.upsertStoriesAndClusters(picked.map((s, i) => ({ ...s, title: titles[i]!, excerpt: null })), []);
    const { tone } = (await get("/ruth-quillfeather")).body;
    expect(tone).toMatchObject({ version: "name-tone-v1", headlines: 3, good: 1, bad: 1, neither: 1 });
    expect(tone.bySource.find((s: any) => s.sourceId === picked[0]!.sourceId)).toMatchObject({ bad: 1, good: 0 });
    expect(tone.evidence.map((e: any) => [e.light, e.because]).sort()).toEqual([["bad", "slams"], ["good", "wins"]]);
  });

  it("drops the page of someone who asked to have none, everywhere it was linked", async () => {
    const { get } = await setup({ HIDDEN_NAMES: "Someone Else, Ruth Quillfeather" });
    expect((await get("/ruth-quillfeather")).status).toBe(404);
    expect(JSON.stringify((await get("?q=quillfeather")).body.items)).not.toContain("Ruth");
    const surname = (await get("/quillfeather")).body;
    expect(surname.slug).toBe("david-quillfeather");
    expect(JSON.stringify([surname.choices, surname.notThese, surname.related, (await get("/zanzibar")).body.related])).not.toContain("Ruth");
  });

  it("asks which one is meant for a shared surname", async () => {
    const { get } = await setup();
    const { body } = await get("/quillfeather");
    expect(body.status).toBe("choose");
    expect(body.choices.map((c: any) => c.slug).sort()).toEqual(["david-quillfeather", "ruth-quillfeather"]);
  });

  it("opens the only match for a surname, and says when a bare surname could be several people", async () => {
    const { store, get, picked } = await setup();
    const all = await store.listStories();
    const david = all.filter((s) => s.title.includes("David Quillfeather"));
    await store.upsertStoriesAndClusters(david.map((s) => ({ ...s, title: "Fans welcome the team" })), []);
    expect((await get("/quillfeather")).body).toMatchObject({ status: "found", slug: "ruth-quillfeather", mixed: false });
    const spare = all.filter((s) => s.clusterId && !s.duplicateOf && ![...picked, ...david].some((x) => x.id === s.id)).slice(0, 4);
    const titles = ["Crowds cheer Quillfeather", "Rivals praise Quillfeather", "Mark Quillfeather sings"];
    await store.upsertStoriesAndClusters([...david.slice(0, 2).map((s, i) => ({ ...s, title: titles[i]!, excerpt: null })), { ...picked[0]!, title: "Critics mock Quillfeather", excerpt: null }, { ...spare[0]!, title: titles[2]!, excerpt: null }], []);
    expect((await get("/quillfeather")).body).toMatchObject({ status: "found", slug: "quillfeather", mixed: true });
  });

  it("links a name to its record, opens it from another spelling and lists it in the story bundle (PRJ-5689)", async () => {
    const { store, app } = await createSandbox();
    const all = (await store.listStories()).filter((s) => !s.duplicateOf && s.clusterId && (s.lifecycle === "active" || s.lifecycle === "ingested"));
    const three = all.filter((s, i) => all.findIndex((x) => x.sourceId === s.sourceId) === i).slice(0, 3);
    const titles = ["Gunners edge closer to title in Premier League", "Arsenal striker out for a month", "Arsenal transfer talks stall over Zorblax Quill"];
    await store.upsertStoriesAndClusters(three.map((s, i) => ({ ...s, title: titles[i]!, excerpt: null })), []);
    const get = async (path: string) => (await (await app.request(`/api/v1${path}`)).json()) as any;
    expect(await get("/names/arsenal")).toMatchObject({ status: "found", slug: "arsenal-fc", reports: 3, entity: { id: "Q9617", status: "linked" }, entityLinksVersion: "entity-links-v1" });
    const { linkedNames } = await get(`/clusters/${three[2]!.clusterId}/bundle`);
    expect(linkedNames.items).toEqual(expect.arrayContaining([expect.objectContaining({ slug: "arsenal-fc" }), expect.objectContaining({ entity: expect.objectContaining({ id: "bl:zorblax-quill", status: "provisional" }) })]));
  });

  it("finds names from the start of any word", async () => {
    const { get } = await setup();
    expect((await get("?q=quill")).body.items).toHaveLength(2);
    expect((await get("?q=feather")).body.items).toHaveLength(0);
  });

  it("has no page for a name with too few reports, and drops hidden stories at once", async () => {
    const { store, get, picked } = await setup();
    expect((await get("/ruth-quillfeather")).status).toBe(200);
    const hidden = (await store.getStory(picked[0]!.id))!;
    await store.upsertStoriesAndClusters([{ ...hidden, lifecycle: "takedown" }], []);
    expect((await get("/ruth-quillfeather")).status).toBe(404);
    expect((await get("/nobody-at-all")).status).toBe(404);
  });
});
