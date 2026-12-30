import { describe, expect, it } from "vitest";
import type { Story } from "@biaslens/shared";
import { createSandbox } from "../src/sandbox";

/** Puts two outlets' headlines into one group of the sample data. */
async function withPair(titles: [string, string], risk = 0) {
  const { req, store } = await createSandbox();
  const cluster = (await store.listClusters()).find((c) => new Set(c.sourceIds).size > 1)!;
  const members = (await store.listStories()).filter((s) => cluster.articleIds.includes(s.id));
  const a = members[0];
  const b = members.find((m) => m.sourceId !== a.sourceId)!;
  const set = (s: Story, title: string): Story => ({ ...s, title, excerpt: null, scores: { ...s.scores!, risk: { ...s.scores!.risk, score: risk, flags: [] } } });
  await store.upsertStoriesAndClusters([set(a, titles[0]), set(b, titles[1])], [{ ...cluster, scores: { ...cluster.scores!, risk } }]);
  return { list: async (query = "") => (await req("GET", `/api/v1/contrasts${query}`)).json.items as any[], clusterId: cluster.id };
}
const CALM: [string, string] = ["Serbia's student-led movement declares victory in presidential election", "Serbia’s student movement faces ideological reckoning after presidential election"];

describe("GET /api/v1/contrasts (PRJ-5970)", () => {
  it("returns both headlines with links, the words behind each tone and a two-panel format", async () => {
    const { list, clusterId } = await withPair(CALM);
    const item = (await list()).find((i) => i.clusterId === clusterId)!;
    expect(item.page).toBe(`/?cluster=${clusterId}`);
    expect(item.warmer.toneWords).toContain("victory");
    expect(item.warmer.url).toMatch(/^https:/);
    expect(item.risk.serious).toBe(false);
    expect(item.format?.panels).toHaveLength(2);
  });

  it("marks serious subjects, suggests no format for them, and can leave them out", async () => {
    for (const [titles, risk] of [[CALM, 75], [["Tributes flow for much loved Hawks player Jarman Impey", "Hawks player Jarman Impey died in boating accident"], 0]] as [[string, string], number][]) {
      const { list, clusterId } = await withPair(titles, risk);
      const item = (await list()).find((i) => i.clusterId === clusterId)!;
      expect(item.risk.serious).toBe(true);
      expect(item.format).toBeNull();
      expect((await list("?includeSerious=false")).some((i) => i.clusterId === clusterId)).toBe(false);
    }
  });
});
