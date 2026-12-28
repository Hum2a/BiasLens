/**
 * Offline demo: fixture feeds -> parse -> normalise -> dedupe -> cluster -> score -> rank -> pick/brief.
 * No network, no API keys, no paid services. Run with: npm run demo:pipeline
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runPipeline, rankClusters, buildMemeBrief } from "@biaslens/core";
import { parseFeedXml, parseGdeltResponse, buildSourceMaps } from "@biaslens/ingestion";
import { SOURCE_REGISTRY_SEED, type Feed, type FeedItem, type Publisher } from "@biaslens/shared";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = (p: string) => readFileSync(path.join(root, "fixtures", p), "utf8");
const NOW = new Date("2026-12-28T12:30:00Z");
const quiet = process.argv.includes("--quiet");

const bbcFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;
const guardianFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "guardian-world-rss")!;
const gdeltFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "gdelt-doc")!;
const bySource = Object.fromEntries(SOURCE_REGISTRY_SEED.publishers.map((p) => [p.id, p]));

const raw: { item: FeedItem; feed: Feed; publisher: Publisher | undefined }[] = [];
for (const item of parseFeedXml(fixture("rss/bbc-world.xml"), bbcFeed.url)) raw.push({ item, feed: bbcFeed, publisher: bySource[bbcFeed.sourceId] });
for (const item of parseFeedXml(fixture("rss/guardian-atom.xml"), guardianFeed.url)) raw.push({ item, feed: guardianFeed, publisher: bySource[guardianFeed.sourceId] });
for (const item of parseGdeltResponse(fixture("gdelt.json"))) raw.push({ item, feed: gdeltFeed, publisher: bySource[gdeltFeed.sourceId] });

const maps = buildSourceMaps(SOURCE_REGISTRY_SEED);
const res = runPipeline(raw, { now: NOW, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds });
const byId = new Map(res.stories.map((s) => [s.id, s]));

const ranked = rankClusters({
  clusters: res.clusters,
  storiesById: byId,
  preset: "meme-hunt",
  sourceNameBySource: maps.sourceNameBySource,
  trustTierBySource: maps.trustTierBySource,
  now: NOW,
});

const top = ranked.items[0];
const cluster = res.clusters.find((c) => c.id === top.clusterId)!;
const story = byId.get(top.storyId)!;
const members = cluster.articleIds.map((id) => byId.get(id)!);
const { brief, handoffPayload } = buildMemeBrief({
  story,
  cluster,
  members,
  sourceNameBySource: maps.sourceNameBySource,
  preset: "meme-hunt",
  claimId: "clm_demo000001",
  now: NOW,
  deepLinkBase: "https://meme.humza.website/editor",
});

const summary = {
  generatedAt: NOW.toISOString(),
  normalizationRejected: res.normalizationRejected,
  duplicateGroups: res.duplicateGroups.length,
  stories: res.stories.length,
  clusters: res.clusters.length,
  preset: ranked.preset,
  topPick: {
    rank: top.rank,
    clusterId: top.clusterId,
    storyId: top.storyId,
    headline: top.headline,
    source: top.sourceName,
    composite: top.composite,
    scores: top.scores,
    explanation: top.explanation,
    contributions: top.contributions,
  },
  otherClusters: ranked.items.slice(1).map((i) => ({ rank: i.rank, headline: i.headline, composite: i.composite, risk: i.scores.risk, lifecycle: i.lifecycle })),
  brief: {
    briefId: brief.briefId,
    contractVersion: brief.contractVersion,
    angles: brief.angles.map((a) => a.id),
    captionDrafts: brief.captionDrafts,
    suggestedFormats: brief.suggestedFormats,
    risk: brief.risk,
    rights: brief.rights,
    attributionLine: brief.attributionLine,
    deepLink: brief.deepLink,
    handoffProvenance: handoffPayload.provenance,
  },
};

if (quiet) {
  if (res.clusters.length < 5 || ranked.items.length < 3 || !brief.deepLink) {
    console.error("Demo pipeline checks failed");
    process.exit(1);
  }
  console.log(`demo ok: ${res.stories.length} stories, ${res.clusters.length} clusters, top="${top.headline}"`);
} else {
  console.log(JSON.stringify(summary, null, 2));
}
