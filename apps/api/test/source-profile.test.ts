import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createSandbox } from "../src/sandbox";
import { renderSourcePage, renderWordingChart } from "../src/source-page";

async function setup() {
  const { app, store } = await createSandbox();
  const stories = await store.listStories();
  const { publishers: items } = (await (await app.request("/api/v1/sources")).json()) as any;
  const known = new Set(items.map((s: any) => s.id));
  const sourceId = stories.find((s) => known.has(s.sourceId))!.sourceId;
  const profile = async (id = sourceId) => {
    const res = await app.request(`/api/v1/sources/${id}/profile`);
    return { status: res.status, body: (await res.json()) as any };
  };
  return { app, store, stories, sourceId, profile };
}

describe("outlet profile (PRJ-5975)", () => {
  it("gives every known fact a source and date, and leaves unrecorded ones null", async () => {
    const { profile } = await setup();
    const { status, body } = await profile();
    expect(status).toBe(200);
    for (const f of body.facts) {
      expect(f.source).toBeTruthy();
      expect(Number.isFinite(Date.parse(f.asOf))).toBe(true);
    }
    expect(body.facts.find((f: any) => f.label === "Founded").value).toBeNull();
    expect(body.facts.find((f: any) => f.label === "Funding").value).toBeNull();
    expect(body.recentHeadlines.length).toBeGreaterThan(0);
  });

  it("never shows placeholder ratings or placeholder ownership dates as real", async () => {
    const { app, profile } = await setup();
    const { publishers: items } = (await (await app.request("/api/v1/sources")).json()) as any;
    let rated = 0;
    for (const s of items) {
      const { body } = await profile(s.id);
      rated += body.leanHistory.length;
      expect(JSON.stringify(body)).not.toMatch(/illustrative|1970-01-01|fixture/i);
    }
    expect(rated).toBeGreaterThan(0);
  });

  it("hides stories from an outlet under review and stories that were taken down", async () => {
    const { store, stories, sourceId, profile } = await setup();
    const before = (await profile()).body;
    const target = stories.find((s) => s.id === before.recentHeadlines[0].storyId)!;
    await store.upsertStoriesAndClusters([{ ...target, lifecycle: "takedown" }], []);
    const after = (await profile()).body;
    expect(after.recentHeadlines.map((h: any) => h.storyId)).not.toContain(target.id);
    expect(after.storyCount).toBe(before.storyCount - 1);
    expect(sourceId).toBe(after.id);
  });

  it("serves an indexable page with structured data, and a 404 page for unknown outlets", async () => {
    const { app, sourceId } = await setup();
    const res = await app.request(`/sources/${sourceId}`);
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain(`<link rel="canonical" href="https://biaslens.humza.website/sources/${sourceId}">`);
    const ld = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)![1]);
    expect(ld.mainEntity["@type"]).toBe("NewsMediaOrganization");
    const missing = await app.request("/sources/not-an-outlet");
    expect(missing.status).toBe(404);
    expect(await missing.text()).toContain("noindex");
    const sitemap = await (await app.request("/sitemap.xml")).text();
    expect(sitemap).toContain(`/sources/${sourceId}</loc>`);
  });

  it("escapes outlet text and refuses script links", async () => {
    const { profile } = await setup();
    const { body } = await profile();
    const html = renderSourcePage({ ...body, name: "</script><img src=x>", recentHeadlines: [{ storyId: "st_1", title: "<b>x</b>", url: "javascript:alert(1)", publishedAt: null }] });
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>x</b>");
    expect(html).not.toContain("javascript:");
  });

  it("is available over MCP, and its pages reach the Worker in production", async () => {
    const { app, sourceId } = await setup();
    const res = await app.request("/api/v1/mcp", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "source_profile", arguments: { id: sourceId } } }) });
    expect(((await res.json()) as any).result.structuredContent.id).toBe(sourceId);
    const workerFirst = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8").match(/run_worker_first = (.*)/)![1];
    for (const p of ["/sources/*", "/sitemap.xml", "/robots.txt", "/.well-known/security.txt"]) expect(workerFirst).toContain(`"${p}"`);
  });

  it("charts loaded words with a table of the same numbers and a source for every event (PRJ-5976)", async () => {
    const { profile, app, sourceId } = await setup();
    const { body } = await profile();
    expect(body.headlineWording.points.reduce((n: number, x: any) => n + x.headlines, 0)).toBeGreaterThan(0);
    for (const e of body.headlineWording.events) expect(e.source).toBeTruthy();
    const html = await (await app.request(`/sources/${sourceId}`)).text();
    expect(html).toContain("Loaded words over time");
    expect(html).toContain("Table of these numbers");

    const leanWords = { left: 0, right: 0, headlines: 81 };
    const points = [
      { from: "2026-12-28", to: "2026-12-28", headlines: 1, loaded: 0, share: 0, low: 0, high: 79.3 },
      { from: "2026-12-30", to: "2026-12-30", headlines: 80, loaded: 2, share: 2.5, low: 0.7, high: 8.7 },
    ];
    const event = (date: string, text: string) => ({ date, kind: "correction" as const, text, source: "The outlet's own notice", sourceUrl: "https://example.com/notice" });
    const chart = renderWordingChart({ version: "v", period: "day", leanWords, points, events: [event("2020-01-01", "Old <b>event</b>"), event("2026-12-29", "Correction")] });
    expect(chart).toContain(">10%<");
    expect(chart).toContain("cut off at the top");
    expect(chart.match(/class="event"/g)).toHaveLength(1);
    expect(chart).toContain("fall outside its dates");
    expect(chart).not.toContain("<b>event");
    expect(chart).toContain('href="https://example.com/notice"');
    expect(chart.match(/<tr><th scope="row">/g)).toHaveLength(2);
    expect(renderWordingChart({ version: "v", period: "day", leanWords, points: [], events: [] })).toContain("No headlines to count yet");
  });
});
