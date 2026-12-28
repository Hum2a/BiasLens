/** Regenerate fixtures/evals/summary-snapshots.json (agent regression snapshots for summaries/briefs, PRJ-6148). */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildMemeBrief, rankClusters, runPipeline } from "@biaslens/core";
import { buildSourceMaps, parseFeedXml, parseGdeltResponse } from "@biaslens/ingestion";
import { SOURCE_REGISTRY_SEED, type Feed, type FeedItem, type Publisher } from "@biaslens/shared";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = (p: string) => readFileSync(path.join(root, "fixtures", p), "utf8");
const NOW = new Date("2026-12-28T12:30:00Z");
const bySource = Object.fromEntries(SOURCE_REGISTRY_SEED.publishers.map((p) => [p.id, p]));
const bbcFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;
const guardianFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "guardian-world-rss")!;
const gdeltFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "gdelt-doc")!;
const raw: { item: FeedItem; feed: Feed; publisher: Publisher | undefined }[] = [];
for (const item of parseFeedXml(fixture("rss/bbc-world.xml"), bbcFeed.url)) raw.push({ item, feed: bbcFeed, publisher: bySource[bbcFeed.sourceId] });
for (const item of parseFeedXml(fixture("rss/guardian-atom.xml"), guardianFeed.url)) raw.push({ item, feed: guardianFeed, publisher: bySource[guardianFeed.sourceId] });
for (const item of parseGdeltResponse(fixture("gdelt.json"))) raw.push({ item, feed: gdeltFeed, publisher: bySource[gdeltFeed.sourceId] });
const pipeline = runPipeline(raw, { now: NOW, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds });
const maps = buildSourceMaps(SOURCE_REGISTRY_SEED);
const byId = new Map(pipeline.stories.map((s) => [s.id, s]));
const ranked = rankClusters({ clusters: pipeline.clusters, storiesById: byId, preset: "meme-hunt", sourceNameBySource: maps.sourceNameBySource, trustTierBySource: maps.trustTierBySource, now: NOW });
const snapshots = ranked.items.slice(0, 8).map((item) => {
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
const out = { generatedWith: "scripts/make-snapshots.ts", now: NOW.toISOString(), preset: "meme-hunt", snapshots };
writeFileSync(path.join(root, "fixtures", "evals", "summary-snapshots.json"), JSON.stringify(out, null, 2) + "\n");
console.log(`wrote ${snapshots.length} snapshots`);
