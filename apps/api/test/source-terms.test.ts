import { describe, expect, it } from "vitest";
import { SOURCE_REGISTRY_SEED, type SourceRegistry } from "@biaslens/shared";
import { validateRegistry } from "@biaslens/ingestion";
import { withdrawnSourceIds, withoutWithdrawnSources } from "../src/withdrawn-sources";

const feed = (id: string) => SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === id)!;

describe("sources whose terms rule out our use (PRJ-6161)", () => {
  it("keeps every licensed, paywalled or forbidden source disabled", () => {
    for (const f of SOURCE_REGISTRY_SEED.feeds) {
      if (f.paywall || ["terms_forbid", "licensed_wire", "metadata_only", "unknown"].includes(f.licenceStatus)) expect(f.enabled, f.id).toBe(false);
    }
    for (const id of ["ap-wire", "reuters-wire", "afp-wire", "pa-wire", "dpa-wire", "nyt-article-search", "cnn-rss", "telegraph-rss", "times-web", "bloomberg-markets-rss", "wsj-world-rss"]) expect(feed(id), id).toBeTruthy();
  });

  it("refuses a registry that switches a forbidden feed back on", () => {
    const registry = { ...SOURCE_REGISTRY_SEED, feeds: SOURCE_REGISTRY_SEED.feeds.map((f) => (f.id === "rnz-national-rss" ? { ...f, enabled: true } : f)) } as SourceRegistry;
    expect(validateRegistry(registry, new Date("2026-12-30T12:00:00Z")).errors).toEqual([expect.stringContaining("ruled out by the publisher's terms")]);
  });

  it("withdraws an outlet only when none of its feeds is allowed", () => {
    expect([...withdrawnSourceIds(SOURCE_REGISTRY_SEED)]).toEqual(expect.arrayContaining(["rnz", "times-of-india"]));
    const f = (sourceId: string, licenceStatus: string) => ({ sourceId, licenceStatus });
    expect([...withdrawnSourceIds({ feeds: [f("a", "terms_forbid"), f("a", "open_feed"), f("b", "terms_forbid")] } as never)]).toEqual(["b"]);
  });

  it("hides stored stories from every lookup and leaves writes alone", async () => {
    const stories = [{ id: "st_1", sourceId: "rnz" }, { id: "st_2", sourceId: "bbc-news" }];
    const clusters = [{ id: "cl_1", sourceIds: ["rnz"], articleIds: ["st_1"] }, { id: "cl_2", sourceIds: ["rnz", "bbc-news"], articleIds: ["st_1", "st_2"] }];
    const saved: string[] = [];
    const full = {
      getStory: async (id: string) => stories.find((s) => s.id === id),
      listStories: async () => stories,
      getCluster: async (id: string) => clusters.find((c) => c.id === id),
      listClusters: async () => clusters,
      findClusterForStory: async (id: string) => clusters.find((c) => c.articleIds.includes(id)),
      saveSomething: async (x: string) => void saved.push(x),
    };
    const view = withoutWithdrawnSources(full as never, () => new Set(["rnz"])) as unknown as typeof full;
    expect(await view.getStory("st_1")).toBeUndefined();
    expect((await view.listStories()).map((s) => s.id)).toEqual(["st_2"]);
    expect(await view.getCluster("cl_1")).toBeUndefined();
    expect((await view.listClusters()).map((c) => c.id)).toEqual(["cl_2"]);
    expect(await view.findClusterForStory("st_1")).toBeUndefined();
    await view.saveSomething("ok");
    expect(saved).toEqual(["ok"]);
  });
});
