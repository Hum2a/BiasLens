/**
 * Source feed outage / poisoning game-day (PRJ-6213).
 * Symptom: BBC feed shows injected/duplicate items during breaking news. Flow: detect -> quarantine (<15 min target)
 * -> verify feed/status banner + rebalanced clusters -> publisher contact template -> release -> post-incident review.
 * Usage: tsx scripts/game-day-source-outage.ts [--json] [--write docs/ops/SOURCE_OUTAGE_GAME_DAY_REPORT.md]
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  SOURCE_REGISTRY_SEED,
  SOURCE_OUTAGE_RUNBOOK,
  SOURCE_QUARANTINE_TARGET_MINUTES,
  type Feed,
  type FeedItem,
  type Publisher,
} from "@biaslens/shared";
import { runPipeline } from "@biaslens/core";
import { parseFeedXml } from "@biaslens/ingestion";
import { MemoryStore } from "../apps/api/src/store";
import { BiasLensService } from "../apps/api/src/service";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = (p: string) => readFileSync(path.join(root, "fixtures", p), "utf8");
const NOW = new Date("2026-12-28T12:30:00Z");
const args = process.argv.slice(2);

const bbcFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;
const guardianFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "guardian-world-rss")!;
const bbcPub = SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === "bbc-news")!;
const guardianPub = SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === "the-guardian")!;
const raw: { item: FeedItem; feed: Feed; publisher: Publisher }[] = [];
for (const it of parseFeedXml(fixture("rss/bbc-world.xml"), bbcFeed.url)) raw.push({ item: it, feed: bbcFeed, publisher: bbcPub });
for (const it of parseFeedXml(fixture("rss/guardian-atom.xml"), guardianFeed.url)) raw.push({ item: it, feed: guardianFeed, publisher: guardianPub });
const pipeline = runPipeline(raw, { now: NOW, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds });
const store = new MemoryStore({ stories: pipeline.stories, clusters: pipeline.clusters, apiKeys: [] });
const service = new BiasLensService({ store, registry: SOURCE_REGISTRY_SEED, env: { RATE_LIMIT_DISABLED: "1" }, now: () => NOW });
const auth = { agent: "opencode", scopes: ["admin", "stories:read"], keyId: "key_drill", profile: null };
const detectedAt = new Date(NOW.getTime() - 5 * 60_000).toISOString(); // detected 5 minutes before quarantine

const before = await service.feed({ preset: "balanced" });
const quarantined = await service.quarantineSource("bbc-news", { reason: "Game-day simulation: injected/duplicate headlines in feed", incidentOpenedAt: detectedAt }, auth, "req_gameday_source_outage");
const during = await service.feed({ preset: "balanced" });
const search = await service.searchStories({ q: "", limit: 50 });
const status = await service.publicStatus();
const searchItems = (search as { items: { story?: { sourceId?: string } }[] }).items ?? [];
const bbcVisibleDuring = searchItems.filter((i) => i.story?.sourceId === "bbc-news").length;
const guardianVisibleDuring = searchItems.filter((i) => i.story?.sourceId === "the-guardian").length;
const released = await service.releaseSourceQuarantine("bbc-news", auth, "req_gameday_source_outage");
const afterReleaseSearch = await service.searchStories({ q: "", limit: 50 });
const bbcVisibleAfter = ((afterReleaseSearch as { items: { story?: { sourceId?: string } }[] }).items ?? []).filter((i) => i.story?.sourceId === "bbc-news").length;

const feedBanner = (during as unknown as { sourceBanner?: unknown }).sourceBanner ?? null;
const checks = {
  quarantinedWithin15Min: quarantined.withinTarget && quarantined.elapsedSeconds < SOURCE_QUARANTINE_TARGET_MINUTES * 60,
  bannerOnFeed: Boolean(feedBanner),
  bannerOnStatusJson: status.quarantinedSources.some((q) => q.sourceId === "bbc-news"),
  bbcHiddenFromSearch: bbcVisibleDuring === 0,
  guardianStillVisible: guardianVisibleDuring > 0,
  rebalanceReported: quarantined.rebalance.affectedClusters > 0,
  releasedRestoresSource: bbcVisibleAfter > 0 && Boolean(released.quarantine.releasedAt),
  publisherTemplateReady: SOURCE_OUTAGE_RUNBOOK.publisherContactTemplate.includes("Subject:") && SOURCE_OUTAGE_RUNBOOK.postIncidentReviewTemplate.includes("Post-incident"),
};
const passed = Object.values(checks).every(Boolean);
const result = {
  version: "source-outage-game-day-v1",
  drillAt: NOW.toISOString(),
  sourceId: "bbc-news",
  detectedAt,
  quarantinedAt: quarantined.quarantine.quarantinedAt,
  elapsedSeconds: quarantined.elapsedSeconds,
  targetMinutes: SOURCE_QUARANTINE_TARGET_MINUTES,
  withinTarget: quarantined.withinTarget,
  rebalance: quarantined.rebalance,
  banner: feedBanner,
  statusQuarantinedSources: status.quarantinedSources,
  searchVisible: { during: { bbc: bbcVisibleDuring, guardian: guardianVisibleDuring }, afterRelease: { bbc: bbcVisibleAfter } },
  releasedAt: released.quarantine.releasedAt,
  checks,
  passed,
};

if (args.includes("--json")) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(`source outage game-day: ${passed ? "PASS" : "FAIL"} | quarantine took ${result.elapsedSeconds}s (target <${SOURCE_QUARANTINE_TARGET_MINUTES * 60}s) | rebalance ${JSON.stringify(result.rebalance)}`);
  for (const [k, v] of Object.entries(checks)) console.log(`  ${v ? "OK  " : "FAIL"} ${k}`);
}

const outIdx = args.indexOf("--write");
if (outIdx >= 0) {
  const out = path.resolve(root, args[outIdx + 1] ?? "docs/ops/SOURCE_OUTAGE_GAME_DAY_REPORT.md");
  const md = [
    "# Source outage / poisoning game-day report (PRJ-6213)",
    "",
    "- **Generated by:** `npm run gameday:source-outage -- --write docs/ops/SOURCE_OUTAGE_GAME_DAY_REPORT.md` (simulated on offline fixtures; no production impact)",
    `- **Scenario:** injected/duplicate headlines detected in the BBC feed during breaking news.`,
    `- **Detected at:** ${result.detectedAt}`,
    `- **Quarantined at:** ${result.quarantinedAt} — elapsed **${result.elapsedSeconds}s** (target < ${SOURCE_QUARANTINE_TARGET_MINUTES * 60}s = 15 min) — **${result.withinTarget ? "PASS" : "FAIL"}**`,
    `- **Release after remediation:** ${result.releasedAt}`,
    `- **Overall:** **${passed ? "PASS" : "FAIL"}**`,
    "",
    "## Checks",
    "",
    "| Check | Result |",
    "| --- | --- |",
    ...Object.entries(checks).map(([k, v]) => `| ${k} | ${v ? "PASS" : "FAIL"} |`),
    "",
    "## Evidence",
    "",
    `- Rebalance: ${JSON.stringify(result.rebalance)}`,
    `- Feed banner: ${JSON.stringify(result.banner)}`,
    `- Search visibility — during quarantine: ${JSON.stringify(result.searchVisible.during)}; after release: ${JSON.stringify(result.searchVisible.afterRelease)}`,
    `- Status page/JSON quarantined sources during incident: ${JSON.stringify(result.statusQuarantinedSources)}`,
    "",
    "Runbook and publisher contact / post-incident review templates: `docs/ops/RUNBOOK_SOURCE_OUTAGE.md`.",
    "",
  ].join("\n");
  writeFileSync(out, md, "utf8");
  console.log(`wrote ${path.relative(root, out).replace(/\\/g, "/")}`);
}
if (!passed) process.exit(1);
