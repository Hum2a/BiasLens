import { expect, it } from "vitest";
import { createSandbox } from "../src/sandbox";

it("filters by topic id, name or other name, over REST and MCP (PRJ-6061)", async () => {
  const { app } = await createSandbox();
  const get = async (p: string) => (await (await app.request(`/api/v1${p}`)).json()) as any;
  const ids = async (t: string) => (await get(`/stories?limit=50&topic=${encodeURIComponent(t)}`)).items.map((i: any) => i.cluster.id).sort();
  const sport = await ids("sport");
  expect(sport.length).toBeGreaterThan(0);
  expect(await ids("topic:sport")).toEqual(sport);
  expect(await ids("Chwaraeon")).toEqual(sport);
  expect(await ids("no such topic")).toEqual([]);
  const feed = async (t: string) => (await get(`/feed?limit=50&topic=${encodeURIComponent(t)}`)).items.map((i: any) => i.clusterId).sort();
  expect(await feed("topic:sport")).toEqual(await feed("sport"));

  const all = await get("/taxonomy");
  expect(all.terms.map((t: any) => t.id)).toEqual(expect.arrayContaining(["topic:health", "region:GB", "language:cy"]));
  expect(all.coverage.stories).toBeGreaterThan(0);
  expect(all.coverage.unclassifiedRate).toBeGreaterThanOrEqual(0);
  expect((await get("/taxonomy?find=soccer")).term.id).toBe("topic:sport.football");
  expect((await get("/taxonomy?find=zzz")).term).toBeNull();
  expect((await app.request("/api/v1/taxonomy?kind=mood")).status).toBe(400);

  const mcp = async (args: object) => JSON.parse(((await (await app.request("/api/v1/mcp", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_taxonomy", arguments: args } }) })).json()) as any).result.content[0].text);
  expect((await mcp({ find: "gaming" })).term.id).toBe("topic:culture.gaming");
  expect((await mcp({})).terms.every((t: any) => t.kind === "topic")).toBe(true);
});
