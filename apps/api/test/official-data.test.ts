import { readFileSync } from "node:fs";
import { SafeFetcher } from "@biaslens/ingestion";
import { describe, expect, it } from "vitest";
import { refreshOfficialData } from "../src/official-data";
import { createSandbox } from "../src/sandbox";

const files = JSON.parse(readFileSync(new URL("../../../fixtures/evals/ons-series.json", import.meta.url), "utf8")).files;
const at = (t: string) => new Date(t);

function site(broken = false) {
  const asked: string[] = [];
  const fetcher = new SafeFetcher({
    retries: 0,
    perHostMinIntervalMs: 0,
    fetchImpl: async (input) => {
      const path = new URL(String(input)).pathname;
      asked.push(path);
      if (path === "/robots.txt") return new Response("Not found", { status: 404 });
      if (broken) return new Response("Down", { status: 503 });
      return new Response(JSON.stringify(files[path.slice(1).replace(/\/data$/, "")]), { headers: { "content-type": "application/json" } });
    },
  });
  return { fetcher, asked };
}

describe("official figures (PRJ-5666)", () => {
  it("reads each series once, then waits for the next release", async () => {
    const { store } = await createSandbox();
    const s = site();
    expect(await refreshOfficialData({ store, fetcher: s.fetcher, now: at("2026-12-30T13:00:00Z") })).toMatchObject({ failed: [], read: { length: 7 } });
    const first = s.asked.length;
    expect((await refreshOfficialData({ store, fetcher: s.fetcher, now: at("2026-12-31T06:00:00Z") })).read).toEqual([]);
    expect(s.asked.length).toBe(first);
    expect((await refreshOfficialData({ store, fetcher: s.fetcher, now: at("2027-01-20T06:00:00Z") })).read).toContain("cpi");
    // The figures come out at 07:00, after the first update of the day.
    expect((await refreshOfficialData({ store, fetcher: s.fetcher, now: at("2027-01-20T13:00:00Z") })).read).toContain("cpi");
  });

  it("keeps what it has when the site is down, and then says unverified instead of mismatch", async () => {
    const { store, req } = await createSandbox();
    await refreshOfficialData({ store, fetcher: site().fetcher, now: at("2026-12-30T13:00:00Z") });
    const down = await refreshOfficialData({ store, fetcher: site(true).fetcher, now: at("2027-01-20T13:00:00Z") });
    expect(down.read).toEqual([]);
    expect(down.failed.map((f) => f.id)).toContain("cpi");
    const ask = async (text: string, when: string) => (await req("GET", `/api/v1/official-figures?text=${encodeURIComponent(text)}&at=${when}`)).json.checks[0].status;
    expect(await ask("UK inflation jumps to 9%", "2027-01-10T09:00:00Z")).toBe("mismatch");
    expect(await ask("UK inflation jumps to 9%", "2027-01-21T09:00:00Z")).toBe("unverified");
  });

  it("shows the check in the evidence pack and bundle, and nothing for stories without one", async () => {
    const { store, req } = await createSandbox();
    await refreshOfficialData({ store, fetcher: site().fetcher, now: at("2026-12-30T13:00:00Z") });
    const story = (await store.listStories()).find((s) => s.clusterId)!;
    expect((await req("GET", `/api/v1/clusters/${story.clusterId}/bundle`)).json.officialFigures).toBeUndefined();
    await store.upsertStoriesAndClusters([{ ...story, title: "UK inflation jumps to 4.8%", excerpt: null, publishedAt: "2026-12-28T09:00:00.000Z" }], []);
    const pack = (await req("GET", `/api/v1/stories/${story.id}/evidence-pack`)).json;
    expect(pack.officialFigures.checks).toMatchObject([{ status: "mismatch", claimed: 4.8, official: { value: 3.6, period: "2026-11" } }]);
    const bundle = (await req("GET", `/api/v1/clusters/${story.clusterId}/bundle`)).json;
    expect(bundle.officialFigures.checks[0]).toMatchObject({ storyId: story.id, status: "mismatch" });
  });

  it("answers over MCP, with the credit the licence asks for", async () => {
    const { store, req } = await createSandbox();
    await refreshOfficialData({ store, fetcher: site().fetcher, now: at("2026-12-30T13:00:00Z") });
    const rpc = await req("POST", "/api/v1/mcp", { body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "official_figures", arguments: { text: "UK unemployment rate hits 4.7%", at: "2026-12-28T09:00:00Z" } } } } as never);
    const text = JSON.stringify(rpc.json);
    expect(text).toContain("Open Government Licence v3.0");
    expect(text).toMatch(/status\W+match/);
  });
});
