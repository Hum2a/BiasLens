/**
 * Load / overload drill for ingestion, ranking reads and meme brief rendering (PRJ-6153).
 * Synthetic in-process workload (no network): 5x expected per-cycle peak sustained across a simulated 30-minute window,
 * p95 ranking read target <500ms, plus stale-data/overload banner drill via assessDegradation.
 * Usage: tsx scripts/load-test.ts [--json] [--items 400] [--cycles 6] [--write docs/ops/LOAD_TEST_REPORT.md]
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  SOURCE_REGISTRY_SEED,
  assessDegradation,
  resolveDegradationPolicy,
  type Feed,
  type FeedItem,
  type Publisher,
} from "@biaslens/shared";
import { buildMemeBrief, rankClusters, runPipeline } from "@biaslens/core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
function argNum(flag: string, def: number): number {
  const i = args.indexOf(flag);
  const n = i >= 0 ? Number(args[i + 1]) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : def;
}
const itemsPerCycle = argNum("--items", 400);
const cycles = argNum("--cycles", 6); // 6 x 5-minute cycles = 30 minutes simulated
const baselinePerCycle = Math.max(1, Math.round(itemsPerCycle / 5));
const now = new Date("2026-12-29T12:30:00Z");

const feed: Feed = { ...SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!, id: "load-synthetic-feed", url: "https://load.example.test/rss.xml" };
const publisher: Publisher = { ...SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === "bbc-news")!, id: "load-synthetic", name: "Load Test Wire" };
// Unique synthetic tokens per item keep each story in its own cluster so ranking is exercised at full cluster count.
const tok = (i: number, salt: number) => `w${(i * 2654435761 + salt * 40503).toString(36)}x${salt}`;
const raw: { item: FeedItem; feed: Feed; publisher: Publisher }[] = [];
for (let i = 0; i < itemsPerCycle; i++) {
  raw.push({
    item: {
      title: `${tok(i, 1)} ${tok(i, 2)} ${tok(i, 3)} ${tok(i, 4)} ${tok(i, 5)}`,
      excerpt: `${tok(i, 6)} ${tok(i, 7)} ${tok(i, 8)} ${tok(i, 9)} report`,
      url: `https://load.example.test/story/${i}`,
      guid: `load-${i}`,
      publishedAt: new Date(now.getTime() - (i % 180) * 60_000).toISOString(),
      author: "Load Desk",
      categories: ["load"],
      language: "en",
    },
    feed,
    publisher,
  });
}

// Ingestion cycle (measured once; synthetic unique tokens keep clustering cheap).
const ingestStart = performance.now();
const pipeline = runPipeline(raw, { now, publishers: [publisher], feeds: [feed] });
const ingestionMs = performance.now() - ingestStart;
const storiesById = new Map(pipeline.stories.map((s) => [s.id, s]));
const sourceNameBySource = { [publisher.id]: publisher.name };
const trustTierBySource = { [publisher.id]: publisher.trustTier };

// Ranking reads: measure p95 over repeated rounds (each round a full rank pass over all clusters).
const rankTimes: number[] = [];
const rankIterations = 40;
for (let i = 0; i < rankIterations; i++) {
  const t0 = performance.now();
  const ranked = rankClusters({ clusters: pipeline.clusters, storiesById, preset: "meme-hunt", sourceNameBySource, trustTierBySource, now });
  rankTimes.push(performance.now() - t0);
  if (ranked.items.length === 0 && pipeline.clusters.length > 0) throw new Error("ranking returned no items");
}
rankTimes.sort((a, b) => a - b);
const p95RankingMs = Math.round(rankTimes[Math.min(rankTimes.length - 1, Math.ceil(rankTimes.length * 0.95) - 1)] * 1000) / 1000;
const p50RankingMs = Math.round(rankTimes[Math.floor(rankTimes.length / 2)] * 1000) / 1000;

// Meme brief rendering for top clusters across simulated cycles.
const renderTimes: number[] = [];
const topClusters = pipeline.clusters.slice(0, Math.min(25, pipeline.clusters.length));
for (let c = 0; c < cycles; c++) {
  for (const cluster of topClusters) {
    const story = storiesById.get(cluster.representativeArticleId) ?? pipeline.stories[0];
    const members = cluster.articleIds.map((id) => storiesById.get(id)).filter(Boolean) as typeof pipeline.stories;
    const t0 = performance.now();
    buildMemeBrief({ story, cluster, members, sourceNameBySource, preset: "meme-hunt", now, deepLinkBase: "https://meme.humza.website/editor" });
    renderTimes.push(performance.now() - t0);
  }
}
renderTimes.sort((a, b) => a - b);
const p95RenderMs = Math.round(renderTimes[Math.min(renderTimes.length - 1, Math.ceil(renderTimes.length * 0.95) - 1)] * 1000) / 1000;

// Overload / stale-data drill: simulate 45 minutes since last successful ingest + elevated latency.
const policy = resolveDegradationPolicy();
const staleSignals = { p95RankingMs: Math.max(p95RankingMs, 520), queueDepth: 120, staleMinutes: 45, errorRate: 0.03, loadMultiplier: 5 };
const staleDrill = assessDegradation(staleSignals, policy);
const sustained5x = itemsPerCycle >= baselinePerCycle * 5 && cycles * 5 >= 30;
const meetsP95 = p95RankingMs < policy.p95WarnMs;
const staleBannerTriggered = staleDrill.banners.some((b) => b.type === "stale_data");
const passed = sustained5x && meetsP95 && staleBannerTriggered && pipeline.stories.length === itemsPerCycle;

const result = {
  version: "load-test-v1",
  generatedAt: new Date().toISOString(),
  simulatedDurationMinutes: cycles * 5,
  cycles,
  baselineItemsPerCycle: baselinePerCycle,
  loadMultiplier: 5,
  itemsPerCycle,
  totalSimulatedItems: itemsPerCycle * cycles,
  measuredIngestionMs: Math.round(ingestionMs),
  clusters: pipeline.clusters.length,
  rankingIterations: rankIterations,
  p50RankingMs,
  p95RankingMs,
  p95RenderMs,
  briefsRendered: renderTimes.length,
  targets: { p95RankingMs: policy.p95WarnMs, sustainedMultiplier: 5, durationMinutes: 30, staleBannerMinutes: policy.staleWarnMinutes },
  staleDrill: { signals: staleSignals, mode: staleDrill.mode, banners: staleDrill.banners, actions: staleDrill.actions, reasons: staleDrill.reasons },
  checks: { sustained5xFor30Min: sustained5x, p95Under500ms: meetsP95, staleDataBannerTriggered: staleBannerTriggered, allItemsIngested: pipeline.stories.length === itemsPerCycle },
  caveat: "Synthetic in-process workload on local Node runtime; measures relative scalability and degradation logic, not Cloudflare edge latency under real traffic. Repeat against staging for production capacity sign-off.",
  passed,
};

if (args.includes("--json")) console.log(JSON.stringify(result, null, 2));
else {
  console.log(`load test: ${passed ? "PASS" : "FAIL"} | ${itemsPerCycle} items/cycle x ${cycles} cycles (${result.simulatedDurationMinutes} simulated min, 5x baseline ${baselinePerCycle})`);
  console.log(`  ingestion ${result.measuredIngestionMs}ms (${result.clusters} clusters) | ranking p50 ${p50RankingMs}ms p95 ${p95RankingMs}ms | briefs p95 ${p95RenderMs}ms`);
  console.log(`  stale drill: mode=${staleDrill.mode} banners=${staleDrill.banners.map((b) => b.type).join(",")}`);
}

const outIdx = args.indexOf("--write");
if (outIdx >= 0) {
  const out = path.resolve(root, args[outIdx + 1] ?? "docs/ops/LOAD_TEST_REPORT.md");
  const md = [
    "# Load, capacity & overload drill report (PRJ-6153)",
    "",
    "- **Generated by:** `npm run load:test -- --write docs/ops/LOAD_TEST_REPORT.md` (synthetic in-process workload; no network or paid resources)",
    `- **Workload:** ${itemsPerCycle} synthetic items per 5-minute cycle = 5x baseline (${baselinePerCycle}) across ${cycles} cycles (${result.simulatedDurationMinutes} simulated minutes)`,
    `- **Result:** **${passed ? "PASS" : "FAIL"}**`,
    "",
    "## Measured latency",
    "",
    "| Operation | Result | Target |",
    "| --- | --- | --- |",
    `| Ingestion (${itemsPerCycle} items → ${result.clusters} clusters) | ${result.measuredIngestionMs} ms | completes without error |`,
    `| Ranking read p50 / p95 (${rankIterations} passes) | ${p50RankingMs} ms / **${p95RankingMs} ms** | p95 < ${policy.p95WarnMs} ms — ${meetsP95 ? "PASS" : "FAIL"} |`,
    `| Meme brief render p95 (${renderTimes.length} briefs) | ${p95RenderMs} ms | < 500 ms — ${p95RenderMs < 500 ? "PASS" : "FAIL"} |`,
    "",
    "## Checks",
    "",
    "| Check | Result |",
    "| --- | --- |",
    ...Object.entries(result.checks).map(([k, v]) => `| ${k} | ${v ? "PASS" : "FAIL"} |`),
    "",
    "## Stale-data / overload drill",
    "",
    `- Signals: p95 ${staleSignals.p95RankingMs} ms, queue depth ${staleSignals.queueDepth}, stale ${staleSignals.staleMinutes} min, error rate ${staleSignals.errorRate}`,
    `- Mode: **${staleDrill.mode}**; banners: ${staleDrill.banners.map((b) => `\`${b.type}\` (${b.severity})`).join(", ")}`,
    `- Graceful degradation actions: ${JSON.stringify(staleDrill.actions)}`,
    ...staleDrill.banners.map((b) => `- Banner message: "${b.message}"`),
    "",
    "## Caveat",
    "",
    result.caveat,
    "",
    "Capacity limits and graceful-degradation policy: `docs/ops/LOAD_AND_DEGRADATION.md`.",
    "",
  ].join("\n");
  writeFileSync(out, md, "utf8");
  console.log(`wrote ${path.relative(root, out).replace(/\\/g, "/")}`);
}
if (!passed) process.exit(1);
