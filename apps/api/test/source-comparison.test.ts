import { describe, expect, it } from "vitest";
import { computeHeadlineStyle } from "@biaslens/shared";
import { createSandbox } from "../src/sandbox";

async function setup() {
  const { app, store } = await createSandbox();
  const known = new Set(((await (await app.request("/api/v1/sources")).json()) as any).publishers.map((p: any) => p.id));
  const byCluster = new Map<string, Set<string>>();
  for (const s of await store.listStories()) if (s.clusterId && known.has(s.sourceId)) byCluster.set(s.clusterId, (byCluster.get(s.clusterId) ?? new Set()).add(s.sourceId));
  const [a, b] = [...[...byCluster.values()].find((v) => v.size > 1)!];
  return { app, store, a, b };
}

describe("comparing two outlets (PRJ-5977)", () => {
  it("lists events both covered, linked to the event, and says what each figure means", async () => {
    const { app, a, b } = await setup();
    const body = (await (await app.request(`/api/v1/sources/compare?a=${a}&b=${b}`)).json()) as any;
    expect(body.sharedCount).toBeGreaterThan(0);
    expect(body.shared[0].page).toBe(`/?cluster=${body.shared[0].clusterId}`);
    for (const k of Object.keys(body.metrics.labels)) expect(body.metrics[k]).toBeTruthy();
    const flipped = (await (await app.request(`/api/v1/sources/compare?a=${b}&b=${a}`)).json()) as any;
    expect(flipped.a).toEqual(body.b);
    expect(flipped.sharedCount).toBe(body.sharedCount);
  });
  it("has a page with its own address that works without scripts", async () => {
    const { app, a, b } = await setup();
    const html = await (await app.request(`/sources/compare?a=${a}&b=${b}`)).text();
    expect(html).toContain(`href="https://biaslens.humza.website/sources/compare?a=${a}&amp;b=${b}"`);
    expect(html).toContain(`<option value="${a}" selected>`);
    expect(html).toContain('href="/?cluster=');
    expect(html).not.toContain("<script");
  });
  it("asks for the second outlet, and asks again when one is repeated or unknown", async () => {
    const { app, a } = await setup();
    expect((await app.request("/sources/compare")).status).toBe(200);
    for (const [query, status, text] of [[`a=${a}`, 200, `value="${a}" selected`], [`a=${a}&b=${a}`, 400, "Choose two different outlets."], [`a=${a}&b=%3Cb%3E`, 404, "does not track"]] as const) {
      const res = await app.request(`/sources/compare?${query}`);
      expect(res.status).toBe(status);
      const html = await res.text();
      expect(html).toContain(text);
      expect(html).not.toContain("<b>");
    }
  });
  it("never shows a story that was taken down", async () => {
    const { app, store, a, b } = await setup();
    const url = `/api/v1/sources/compare?a=${a}&b=${b}`;
    const before = (await (await app.request(url)).json()) as any;
    const id = before.shared[0].a.storyId;
    await store.upsertStoriesAndClusters([{ ...(await store.listStories()).find((s) => s.id === id)!, lifecycle: "takedown" }], []);
    expect(JSON.stringify((await (await app.request(url)).json()) as any)).not.toContain(id);
  });
  it("gives agents the same answer", async () => {
    const { app, a, b } = await setup();
    const res = await app.request("/api/v1/mcp", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "compare_sources", arguments: { a, b } } }) });
    expect(JSON.stringify(await res.json())).toContain("source-comparison-v1");
  });
});

it("counts phrases in single quotes, but not apostrophes", () => {
  const quotes = (t: string) => computeHeadlineStyle(t).quoteCount;
  expect(quotes("'Rig and die': Nigeria's campaign")).toBe(2);
  expect(quotes("PM calls it ‘a disgrace’")).toBe(2);
  expect(quotes("Nigeria's voters don't agree with Labour's plan")).toBe(0);
});
