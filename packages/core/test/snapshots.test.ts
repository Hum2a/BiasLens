import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { buildMemeBrief, rankClusters, runPipeline } from "../src/index";
import { SOURCE_REGISTRY_SEED } from "@biaslens/shared";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const fixture = (p: string) => readFileSync(path.join(root, "fixtures", p), "utf8");
const NOW = new Date("2026-12-28T12:30:00Z");

function fixtureItems() {
  // Parse fixtures without importing ingestion (keeps core dependency direction clean); minimal re-use via dynamic import.
  return import("../../../packages/ingestion/src/index").then((ing) => {
    const bySource = Object.fromEntries(SOURCE_REGISTRY_SEED.publishers.map((p) => [p.id, p]));
    const bbcFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;
    const guardianFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "guardian-world-rss")!;
    const gdeltFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "gdelt-doc")!;
    const raw: { item: any; feed: any; publisher: any }[] = [];
    for (const item of ing.parseFeedXml(fixture("rss/bbc-world.xml"), bbcFeed.url)) raw.push({ item, feed: bbcFeed, publisher: bySource[bbcFeed.sourceId] });
    for (const item of ing.parseFeedXml(fixture("rss/guardian-atom.xml"), guardianFeed.url)) raw.push({ item, feed: guardianFeed, publisher: bySource[guardianFeed.sourceId] });
    for (const item of ing.parseGdeltResponse(fixture("gdelt.json"))) raw.push({ item, feed: gdeltFeed, publisher: bySource[gdeltFeed.sourceId] });
    const maps = ing.buildSourceMaps(SOURCE_REGISTRY_SEED);
    return { raw, maps };
  });
}

describe("agent regression snapshots for summaries/briefs (PRJ-6148)", () => {
  it("matches committed deterministic snapshots and is stable across runs", async () => {
    const { raw, maps } = await fixtureItems();
    const build = () => {
      const pipeline = runPipeline(raw, { now: NOW, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds });
      const byId = new Map(pipeline.stories.map((s) => [s.id, s]));
      const ranked = rankClusters({ clusters: pipeline.clusters, storiesById: byId, preset: "meme-hunt", sourceNameBySource: maps.sourceNameBySource, trustTierBySource: maps.trustTierBySource, now: NOW });
      return ranked.items.slice(0, 8).map((item) => {
        const cluster = pipeline.clusters.find((c) => c.id === item.clusterId)!;
        const story = byId.get(item.storyId)!;
        const members = cluster.articleIds.map((id) => byId.get(id)!);
        const { brief } = buildMemeBrief({ story, cluster, members, sourceNameBySource: maps.sourceNameBySource, preset: "meme-hunt", now: NOW, deepLinkBase: "https://meme.humza.website/editor" });
        return {
          rank: item.rank,
          clusterId: item.clusterId,
          storyId: item.storyId,
          headline: item.headline,
          sourceName: item.sourceName,
          composite: item.composite,
          explanation: item.explanation,
          summary: cluster.summary,
          memberCount: cluster.articleIds.length,
          briefId: brief.briefId,
          angles: brief.angles.map((a) => a.id),
          captionDrafts: brief.captionDrafts.map((c) => ({ style: c.style, text: c.text })),
          suggestedFormats: brief.suggestedFormats,
          attributionLine: brief.attributionLine,
        };
      });
    };
    const first = build();
    const second = build();
    expect(second).toEqual(first);
    const committed = JSON.parse(fixture("evals/summary-snapshots.json"));
    expect(committed.snapshots).toEqual(first);
  });
});
