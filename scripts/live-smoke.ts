/**
 * Live smoke: fetch enabled feeds from the real network, respecting robots/rate limits,
 * then run the offline pipeline on what came back. No API keys required (Guardian API skipped if absent).
 * Usage: npm run smoke:live
 */
import { SOURCE_REGISTRY_SEED } from "@biaslens/shared";
import { SafeFetcher, buildSourceMaps, fetchAllFeeds, validateRegistry } from "@biaslens/ingestion";
import { runPipeline, rankClusters } from "@biaslens/core";

const registry = SOURCE_REGISTRY_SEED;
const validation = validateRegistry(registry, new Date());
if (!validation.ok) {
  console.error("Registry invalid:", validation.errors);
  process.exit(1);
}
const now = new Date();
const fetcher = new SafeFetcher({ timeoutMs: 12_000, retries: 1, perHostMinIntervalMs: 1500 });
const result = await fetchAllFeeds(registry, fetcher, { env: process.env, now: () => now.getTime(), concurrency: 2 });
for (const r of result.results) {
  console.log(`${r.feedId.padEnd(26)} ${r.status.padEnd(16)} items=${String(r.items.length).padStart(3)} ${r.errorClass ?? ""} ${r.errorMessage ?? ""}`.trim());
}
const maps = buildSourceMaps(registry);
const pipeline = runPipeline(result.items, { now, publishers: registry.publishers, feeds: registry.feeds });
const byId = new Map(pipeline.stories.map((s) => [s.id, s]));
const ranked = rankClusters({ clusters: pipeline.clusters, storiesById: byId, preset: "meme-hunt", sourceNameBySource: maps.sourceNameBySource, trustTierBySource: maps.trustTierBySource, now });
console.log(`LIVE SMOKE: okFeeds=${result.okCount} errors=${result.errorCount} skipped=${result.skippedCount} rawItems=${result.items.length} clusters=${pipeline.clusters.length} ranked=${ranked.items.length}`);
if (ranked.items[0]) console.log(`top: ${ranked.items[0].headline} [${ranked.items[0].sourceName}] score=${ranked.items[0].composite}`);
if (result.okCount === 0) process.exit(2);
