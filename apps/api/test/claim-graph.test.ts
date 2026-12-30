import { describe, expect, it } from "vitest";
import { createSandbox } from "../src/sandbox";

const at = "2026-12-28T10:00:00.000Z";
const NHS = "https://www.england.nhs.uk/a";

async function setup(count = 0) {
  const box = await createSandbox();
  const stories = await box.store.listStories();
  const base = stories.find((s) => s.clusterId)!;
  const cluster = (await box.store.getCluster(base.clusterId!))!;
  const make = (id: string, sourceId: string, title: string, clusterId: string | null = cluster.id, url = `https://example.com/${id}`) => ({ ...base, id, sourceId, title, excerpt: null, url, canonicalUrl: url, clusterId, duplicateOf: null, publishedAt: at });
  const mine = [
    make("st_g1", "bbc-news", "NHS England opens 14 gambling clinics"),
    make("st_g2", "the-guardian", "NHS England opens 14 gambling clinics for women"),
    make("st_g3", "sky-news", "NHS England has not opened 14 gambling clinics"),
    make("st_g4", "npr", "Minister resigns over 30 missing invoices"),
    ...Array.from({ length: count }, (_, i) => make(`st_x${i}`, "npr", `Council number ${i} approves ${100 + i} new homes`)),
  ];
  const release = make("st_official1", "nhs-england", "NHS England opens 14 new specialist gambling clinics", null, NHS);
  await box.store.upsertStoriesAndClusters([...mine, release], [{ ...cluster, articleIds: mine.map((s) => s.id), representativeArticleId: "st_g1", representativeHeadline: mine[0]!.title }]);
  const graph = async (q = "") => (await box.req("GET", `/api/v1/stories/st_g1/claim-graph${q}`)).json;
  return { ...box, graph };
}

describe("claim graph (PRJ-5659)", () => {
  it("goes from a claim to who supports it, who denies it and who published it", async () => {
    const { graph } = await setup();
    const g = await graph("?limit=25");
    const claim = g.nodes.find((n: any) => n.kind === "claim" && /opens 14 gambling/.test(n.label));
    const from = g.edges.filter((e: any) => e.from === claim.id);
    expect(from.filter((e: any) => e.kind === "supports").map((e: any) => e.source.id).sort()).toEqual(["bbc-news", "the-guardian"]);
    expect(from.filter((e: any) => e.kind === "refutes").map((e: any) => e.source.id)).toEqual(["sky-news"]);
    expect(from.find((e: any) => e.kind === "published_by")).toMatchObject({ to: "official:st_official1", source: { name: "NHS England" } });
    expect(g.nodes.find((n: any) => n.id === "official:st_official1").url).toBe(NHS);
  });

  it("gives every link a source and a time, and never points at a missing node", async () => {
    const { graph } = await setup(40);
    const g = await graph("?limit=25");
    const ids = new Set(g.nodes.map((n: any) => n.id));
    for (const e of g.edges) {
      expect(e.source.id && e.source.name && e.source.rule).toBeTruthy();
      expect(Number.isNaN(Date.parse(e.at))).toBe(false);
      expect(ids.has(e.from) && ids.has(e.to)).toBe(true);
    }
    expect(g.nodes.length).toBeLessThanOrEqual(80);
    expect(g.truncated).toBe(true);
  });

  it("lists claims nothing backs up, and not the ones something does", async () => {
    const { graph } = await setup();
    const g = await graph("?limit=25");
    const orphans = g.nodes.filter((n: any) => g.orphans.includes(n.id.slice(6))).map((n: any) => n.label);
    expect(orphans.some((t: string) => /30 missing invoices/.test(t))).toBe(true);
    expect(orphans.some((t: string) => /opens 14/.test(t))).toBe(false);
  });

  it("returns one claim's neighbourhood, over REST and MCP alike", async () => {
    const { graph, req } = await setup();
    const id = (await graph()).nodes.find((n: any) => n.kind === "claim").id.slice(6);
    const one = await graph(`?claimId=${id}`);
    expect(one.nodes.filter((n: any) => n.kind === "claim").map((n: any) => n.id)).toEqual([`claim:${id}`]);
    const rpc = await req("POST", "/api/v1/mcp", { body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "claim_graph", arguments: { id: "st_g1", claimId: id } } } } as never);
    expect(JSON.stringify(rpc.json)).toMatch(/claim-graph-v1/);
    expect(JSON.stringify(rpc.json)).toContain(id);
    expect((await req("GET", "/api/v1/stories/st_g1/claim-graph?claimId=ccl_none")).status).toBe(404);
  });
});
