/**
 * Offline fetcher load/soak simulation at target source counts (PRJ-5612).
 * Uses real scheduler/fair-queue/adaptive-cadence + SafeFetcher/fetchAllFeeds with a mock transport
 * (no network, no paid resources, $0). Usage:
 *   tsx scripts/fetcher-soak.ts [--json] [--write docs/ops/FETCHER_SOAK_REPORT.md] [--latency-ms 1]
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SOURCE_REGISTRY_SEED, type Feed, type Publisher, type SourceRegistry } from "@biaslens/shared";
import { SafeFetcher, fetchAllFeeds, orderFairQueue, resolveAdaptiveCadencePolicy, selectDueFeeds, type FeedSyncState } from "@biaslens/ingestion";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const latencyIdx = args.indexOf("--latency-ms");
const latencyMs = latencyIdx >= 0 && Number.isFinite(Number(args[latencyIdx + 1])) ? Math.max(0, Number(args[latencyIdx + 1])) : 1;
const baseFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;
const basePub = SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === "bbc-news")!;
const start = new Date("2026-12-28T12:00:00.000Z").getTime();
const CYCLE_INTERVAL_MS = 30 * 60_000;

type Scenario = { name: string; sources: number; feedsPerSource: number; budget: number; cycles: number };

const scenarios: Scenario[] = [
  { name: "100 sources x 1 feed", sources: 100, feedsPerSource: 1, budget: 100, cycles: 3 },
  { name: "500 sources x 1 feed", sources: 500, feedsPerSource: 1, budget: 500, cycles: 2 },
  { name: "1000 sources x 1 feed", sources: 1000, feedsPerSource: 1, budget: 1000, cycles: 2 },
  { name: "100 sources x 5 feeds (fair cap 200/cycle)", sources: 100, feedsPerSource: 5, budget: 200, cycles: 3 },
];

const rssBody = `<?xml version="1.0"?><rss version="2.0"><channel><title>Soak</title><item><title>Soak headline A</title><link>https://soak.example/a</link><guid>soak-a</guid></item><item><title>Soak headline B</title><link>https://soak.example/b</link><guid>soak-b</guid></item></channel></rss>`;

function buildRegistry(sc: Scenario): { registry: SourceRegistry; publishers: Publisher[]; feeds: Feed[] } {
  const publishers: Publisher[] = [];
  const feeds: Feed[] = [];
  for (let s = 0; s < sc.sources; s++) {
    const sourceId = `soak-src-${String(s).padStart(4, "0")}`;
    publishers.push({ ...basePub, id: sourceId, name: `Soak Source ${s}`, homepage: `https://${sourceId}.example/` });
    for (let f = 0; f < sc.feedsPerSource; f++) {
      feeds.push({
        ...baseFeed,
        id: `${sourceId}-f${f}`,
        sourceId,
        url: `https://${sourceId}.example/feed-${f}.xml`,
        cadenceMinutes: 10,
        priority: 2,
        enabled: true,
        notes: "synthetic soak feed",
      });
    }
  }
  return { registry: { ...SOURCE_REGISTRY_SEED, publishers, feeds }, publishers, feeds };
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx] * 100) / 100;
}

const results: any[] = [];
let totalElapsedMs = 0;
for (const sc of scenarios) {
  const { registry, feeds } = buildRegistry(sc);
  const totalFeeds = feeds.length;
  const states: Record<string, FeedSyncState> = {};
  const feedById = new Map(feeds.map((f) => [f.id, f]));
  const cycleResults: any[] = [];
  const allFeedLatencies: number[] = [];
  const uniqueAttempted = new Set<string>();
  let totalItems = 0;
  let totalErrors = 0;
  let maxPerSourceInCycle = 0;
  let minSourcesCoveredInCycle = Number.POSITIVE_INFINITY;
  let cyclesWithAllDueCoveredBySource = 0;
  const adaptivePolicy = resolveAdaptiveCadencePolicy({});
  const startedScenario = performance.now();
  for (let cycle = 0; cycle < sc.cycles; cycle++) {
    const now = new Date(start + cycle * CYCLE_INTERVAL_MS);
    const dueAll = selectDueFeeds(registry, states, now, { maxFeeds: Number.MAX_SAFE_INTEGER, adaptiveCadence: true, adaptivePolicy, fairAcrossSources: true });
    const selected = selectDueFeeds(registry, states, now, { maxFeeds: sc.budget, adaptiveCadence: true, adaptivePolicy, fairAcrossSources: true });
    // Fair queue stats for this cycle.
    const fairStats = orderFairQueue(dueAll, { maxFeeds: sc.budget }).stats;
    const perSource = new Map<string, number>();
    for (const d of selected) perSource.set(d.feed.sourceId, (perSource.get(d.feed.sourceId) ?? 0) + 1);
    const maxPerSrc = Math.max(0, ...perSource.values());
    maxPerSourceInCycle = Math.max(maxPerSourceInCycle, maxPerSrc);
    if (cycle === 0) minSourcesCoveredInCycle = Math.min(minSourcesCoveredInCycle, perSource.size);
    if (sc.feedsPerSource > 1 && perSource.size === sc.sources) cyclesWithAllDueCoveredBySource++;
    if (selected.length === 0) {
      cycleResults.push({ cycle, selected: 0, feedsAttempted: 0, ok: 0, error: 0, items: 0, cycleMs: 0, feedsPerSec: 0, uniqueSources: 0 });
      continue;
    }
    const selectedRegistry: SourceRegistry = { ...registry, feeds: selected.map((d) => d.feed) };
    let calls = 0;
    const fetcher = new SafeFetcher({
      perHostMinIntervalMs: 0,
      retries: 0,
      timeoutMs: 5000,
      fetchImpl: async (url) => {
        calls++;
        void url;
        if (latencyMs > 0) await new Promise((resolve) => setTimeout(resolve, latencyMs));
        return new Response(rssBody, { status: 200, headers: { "content-type": "application/rss+xml" } });
      },
    });
    const cycleStart = performance.now();
    const cycleBaseMs = now.getTime();
    const all = await fetchAllFeeds(selectedRegistry, fetcher, {
      respectRobots: false,
      concurrency: 4,
      // Monotonic simulated clock: starts at cycle time, advances with wall time so latencyMs is measured
      // while fetchedAt stays anchored to the simulated cycle (next cycle is +30m).
      now: () => Math.floor(cycleBaseMs + (performance.now() - cycleStart)),
    });
    const cycleMs = Math.round((performance.now() - cycleStart) * 100) / 100;
    let items = 0;
    let errors = 0;
    for (const r of all.results) {
      if (r.status === "ok" || r.status === "not_modified") {
        items += r.items.length;
        if (r.latencyMs !== undefined) allFeedLatencies.push(r.latencyMs);
        const prev = states[r.feedId];
        uniqueAttempted.add(r.feedId);
        states[r.feedId] = {
          ...(prev ?? { feedId: r.feedId }),
          lastSuccessAt: r.fetchedAt,
          lastStatus: r.status,
          lastItems: r.items.length,
          consecutiveFailures: 0,
          itemsPerHour: r.itemsPerHour ?? prev?.itemsPerHour ?? null,
        };
      } else if (r.status === "error") {
        errors++;
        const prev = states[r.feedId];
        uniqueAttempted.add(r.feedId);
        states[r.feedId] = {
          ...(prev ?? { feedId: r.feedId }),
          lastErrorAt: r.fetchedAt,
          lastErrorClass: r.errorClass ?? "Error",
          lastStatus: "error",
          consecutiveFailures: (prev?.consecutiveFailures ?? 0) + 1,
        };
      }
    }
    totalItems += items;
    totalErrors += errors;
    cycleResults.push({
      cycle,
      selected: selected.length,
      feedsAttempted: all.results.length,
      ok: all.results.filter((r) => r.status === "ok" || r.status === "not_modified").length,
      error: errors,
      items,
      cycleMs,
      feedsPerSec: cycleMs > 0 ? Math.round((all.results.length / (cycleMs / 1000)) * 100) / 100 : 0,
      uniqueSources: perSource.size,
      maxPerSource: maxPerSrc,
      fairQueueSkippedByMaxFeeds: fairStats.skippedByMaxFeeds,
      fetchCalls: calls,
    });
  }
  const scenarioMs = Math.round((performance.now() - startedScenario) * 100) / 100;
  totalElapsedMs += scenarioMs;
  const allUniqueCovered = uniqueAttempted.size === totalFeeds;
  const fairnessOk = sc.feedsPerSource === 1 || cyclesWithAllDueCoveredBySource === sc.cycles;
  const p95 = percentile(allFeedLatencies, 95);
  const passed = totalErrors === 0 && allUniqueCovered && fairnessOk && p95 < 250;
  results.push({
    name: sc.name,
    sources: sc.sources,
    feedsPerSource: sc.feedsPerSource,
    totalFeeds,
    budgetPerCycle: sc.budget,
    cycles: sc.cycles,
    passed,
    scenarioMs,
    totalAttempts: cycleResults.reduce((s, c) => s + c.feedsAttempted, 0),
    totalItems,
    totalErrors,
    uniqueFeedsAttempted: uniqueAttempted.size,
    allUniqueCovered,
    fairnessOk,
    maxPerSourceInCycle,
    minSourcesCoveredInCycle: minSourcesCoveredInCycle === Number.POSITIVE_INFINITY ? 0 : minSourcesCoveredInCycle,
    latencyMs: { p50: percentile(allFeedLatencies, 50), p95, p99: percentile(allFeedLatencies, 99), max: allFeedLatencies.length ? Math.max(...allFeedLatencies) : 0 },
    cycleResults,
  });
}
const passed = results.every((r) => r.passed) && totalElapsedMs < 30_000;
const report = {
  version: "fetcher-soak-v1",
  generatedAt: new Date(start + Math.max(...scenarios.map((s) => s.cycles)) * CYCLE_INTERVAL_MS).toISOString(),
  environment: { mode: "offline-mock-transport", simulatedLatencyMs: latencyMs, concurrency: 4, adaptiveCadence: true, fairQueue: true, networkCalls: 0, paidCostUsd: 0 },
  passed,
  totalElapsedMs: Math.round(totalElapsedMs * 100) / 100,
  thresholds: { maxP95LatencyMs: 250, maxErrors: 0, requireAllUniqueFeedsCovered: true, maxTotalElapsedMs: 30_000 },
  scenarios: results,
  notes: [
    "Offline synthetic soak: no external network calls, no secrets, $0 spend.",
    "Uses the real scheduler/fair-queue/adaptive-cadence and SafeFetcher/fetchAllFeeds code paths with a mock transport.",
    "Production capacity still depends on Cloudflare Workers CPU/subrequest limits and real provider latencies; re-run live smoke/synthetic checks after source-mix changes.",
  ],
};
if (args.includes("--json")) console.log(JSON.stringify(report, null, 2));
else console.log(`fetcher soak: ${passed ? "PASS" : "FAIL"} | ${results.map((r) => `${r.name}: ${r.totalAttempts} attempts, p95 ${r.latencyMs.p95}ms, unique ${r.uniqueFeedsAttempted}/${r.totalFeeds}`).join(" | ")}`);
const idx = args.indexOf("--write");
if (idx >= 0) {
  const out = path.resolve(root, args[idx + 1] ?? "docs/ops/FETCHER_SOAK_REPORT.md");
  const md = [
    "# Fetcher load/soak report (PRJ-5612)",
    "",
    "- **Generated by:** `npm run soak:fetcher -- --write docs/ops/FETCHER_SOAK_REPORT.md` (`scripts/fetcher-soak.ts`; offline mock transport, no network/paid resources)",
    `- **Version:** ${report.version}`,
    "- **Environment:** offline mock transport, simulated latency " + latencyMs + "ms, concurrency 4, adaptive cadence on, fair queue on, $0.",
    `- **Result:** **${passed ? "PASS" : "FAIL"}** — total elapsed ${report.totalElapsedMs}ms; thresholds p95 < 250ms, zero errors, all unique feeds covered, total < 30s.`,
    "",
    "| Scenario | Feeds | Budget/cycle | Cycles | Attempts | Items | Unique covered | Fairness | p50 / p95 / p99 (ms) | Elapsed (ms) | Result |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- | ---: | --- |",
    ...results.map((r) => `| ${r.name} | ${r.totalFeeds} | ${r.budgetPerCycle} | ${r.cycles} | ${r.totalAttempts} | ${r.totalItems} | ${r.uniqueFeedsAttempted}/${r.totalFeeds} | ${r.fairnessOk ? "ok" : "fail"} (max/source ${r.maxPerSourceInCycle}) | ${r.latencyMs.p50} / ${r.latencyMs.p95} / ${r.latencyMs.p99} | ${r.scenarioMs} | ${r.passed ? "PASS" : "FAIL"} |`),
    "",
    "## Cycle detail",
    "",
    "| Scenario | Cycle | Selected | Attempted | OK | Error | Items | Cycle ms | Feeds/sec | Sources | Max/source | Fair skipped |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...results.flatMap((r) => r.cycleResults.map((c: any) => `| ${r.name} | ${c.cycle} | ${c.selected} | ${c.feedsAttempted} | ${c.ok} | ${c.error} | ${c.items} | ${c.cycleMs} | ${c.feedsPerSec} | ${c.uniqueSources} | ${c.maxPerSource} | ${c.fairQueueSkippedByMaxFeeds} |`)),
    "",
    "## Notes",
    "",
    ...report.notes.map((n) => `- ${n}`),
    "",
    "Docs: `docs/ops/FETCHER_SOAK.md`; scheduler fairness/cadence: `docs/ops/ADAPTIVE_CADENCE_FAIR_QUEUE.md`.",
    "",
  ].join("\n");
  writeFileSync(out, md, "utf8");
  if (!args.includes("--json")) console.log(`wrote ${path.relative(root, out).replace(/\\/g, "/")}`);
}
if (!passed) process.exit(1);
