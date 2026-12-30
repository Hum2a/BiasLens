import { describe, expect, it } from "vitest";
import { findCoordination, type CoordinationItem } from "@biaslens/core";
import { createSandbox } from "../src/sandbox";

const T0 = Date.parse("2026-12-28T09:00:00Z");
const TEXT = "Miracle battery firm set to triple in value says expert";
/** Copies of one headline, a few minutes apart. */
const burst = (outlets: number, over: (i: number) => Partial<CoordinationItem> = () => ({})): CoordinationItem[] =>
  Array.from({ length: outlets }, (_, i) => ({ id: `s${i}`, sourceId: `site-${i}`, title: TEXT, at: new Date(T0 + i * 3 * 60_000).toISOString(), url: `https://site-${i}.example/a`, trustTier: 4, ...over(i) }));
const status = (items: CoordinationItem[]) => findCoordination(items).status;

describe("the same text at the same time (PRJ-5673)", () => {
  // Each pair: a seeded campaign, then an ordinary burst that differs in one way.
  it.each<[string, CoordinationItem[], CoordinationItem[]]>([
    ["little-known outlets, or well-known ones", burst(4), burst(4, () => ({ trustTier: 1 }))],
    ["within half an hour, or over a day", burst(4), burst(4, (i) => ({ at: new Date(T0 + i * 4 * 3600_000).toISOString() }))],
    ["no agency, or agency copy", burst(4), burst(4, () => ({ agency: "PA Media" }))],
    ["the same words, or the same event in other words", burst(4), burst(4, (i) => ({ title: ["Quake of magnitude six hits northern Japan", "Japan earthquake: thousands told to leave homes", "Buildings shake in Tokyo as strong quake strikes", "Tsunami warning after powerful tremor off Honshu"][i]! }))],
    ["their own text, or copied from a well-known outlet", burst(5), burst(5, (i) => ({ trustTier: i === 0 ? 1 : 4 }))],
    ["several outlets, or one posting again and again", burst(4), burst(6, () => ({ sourceId: "site-0" }))],
    ["small edits, or a short headline that repeats by chance", burst(3, (i) => ({ title: `${TEXT}${["", " today", "!"][i]}` })), burst(4, () => ({ title: "Weather forecast today" }))],
  ])("flags %s", (_name, campaign, ordinary) => {
    expect(status(campaign)).toBe("found");
    expect(status(ordinary)).toBe("none");
  });

  it("is more sure when the outlets share a website or owner, and never certain", () => {
    const plain = findCoordination(burst(3)).items[0]!;
    const linked = findCoordination(burst(3, (i) => ({ url: `https://www.network.example/${i}`, ownership: "Example Holdings" }))).items[0]!;
    expect(linked.shared.websites).toEqual(["network.example"]);
    expect(linked.shared.owners).toHaveLength(1);
    expect(linked.confidence).toBeGreaterThan(plain.confidence);
    expect(findCoordination(burst(40, () => ({ at: new Date(T0).toISOString(), url: "https://a.example/" }))).items[0]!.confidence).toBeLessThan(1);
  });

  it("gives the same answer in any order, twice over, and copes with bad data", () => {
    const items = burst(5);
    const once = findCoordination(items);
    expect(findCoordination([...items].reverse())).toEqual(once);
    expect(findCoordination([...items, ...items])).toEqual(once);
    expect(findCoordination([]).status).toBe("none");
    expect(findCoordination(burst(4, (i) => (i ? { at: "soon", url: "not a link" } : {}))).status).toBe("none");
  });

  it("shows in the bundle, the story check and the admin report, including copies set aside as duplicates", async () => {
    const { store, req, keys } = await createSandbox();
    const lead = (await store.listStories()).find((s) => !s.duplicateOf && s.clusterId && s.lifecycle === "active")!;
    const before = (await req("GET", `/api/v1/clusters/${lead.clusterId}/bundle`)).json;
    expect(before.coordination.status).toBe("none");
    const at = "2026-12-28T11:00:00.000Z";
    const copies = [0, 1, 2, 3].map((i) => ({ ...lead, id: i ? `copy_${i}` : lead.id, sourceId: `unknown-${i}`, title: TEXT, excerpt: null, author: null, syndication: undefined, publishedAt: at, duplicateOf: i ? lead.id : null, url: `https://u${i}.example/a`, canonicalUrl: `https://u${i}.example/a` }));
    await store.upsertStoriesAndClusters(copies as any, []);
    for (const [path, key] of [[`/api/v1/clusters/${lead.clusterId}/bundle`, undefined], [`/api/v1/stories/${lead.id}/gaming-risk`, undefined], ["/api/v1/admin/gaming/report", keys.admin]] as const) {
      const { json } = await req("GET", path, { key });
      expect([path, json.coordination.items[0]?.sourceIds.length]).toEqual([path, 4]);
    }
  });
});
