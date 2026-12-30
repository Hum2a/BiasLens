/**
 * What a change to the ranking presets does to what readers see (PRJ-6209).
 *   npx tsx scripts/ranking-readout.ts --stories stories.json          compare the presets in the code with the last saved ones
 *   ... --write                                                         and save the result, which the test in CI needs
 *   ... --try '{"preset":"breaking","weights":{"freshness":1}}'         try weights without changing the code
 * stories.json is a list of { source_id, title, excerpt, published_at, url }. It is not saved in the repository.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { compareExposure, exposureShares, rankClusters, runPipeline, type FairnessReadout, type PipelineItem } from "@biaslens/core";
import { PRESETS, PRESET_VERSION, SOURCE_REGISTRY_SEED, defaultExperimentTemplate, type PresetConfig, type PresetName } from "@biaslens/shared";

const FILE = new URL("../docs/ops/ranking-readout.json", import.meta.url);
const arg = (name: string) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };

interface Row { source_id: string; title: string; excerpt?: string | null; published_at: string; url: string }
const file = arg("--stories");
if (!file) throw new Error("--stories <file> is required");
const raw = JSON.parse(readFileSync(file, "utf8"));
const rows: Row[] = raw[0]?.results ?? raw.results ?? raw;
const now = new Date(Math.max(...rows.map((r) => Date.parse(r.published_at) || 0)));
const recent = rows.filter((r) => now.getTime() - Date.parse(r.published_at) < 72 * 3600_000);
const items = recent.flatMap((r): PipelineItem[] => {
  const feed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.sourceId === r.source_id);
  return feed ? [{ feed, publisher: SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === r.source_id), item: { url: r.url, title: r.title, excerpt: r.excerpt ?? "", publishedAt: r.published_at, categories: [] } as unknown as PipelineItem["item"] }] : [];
});
const { stories, clusters } = runPipeline(items, { now, publishers: SOURCE_REGISTRY_SEED.publishers, feeds: SOURCE_REGISTRY_SEED.feeds });
const storiesById = new Map(stories.map((s) => [s.id, s]));
const clusterById = new Map(clusters.map((c) => [c.id, c]));
const trustTierBySource = Object.fromEntries(SOURCE_REGISTRY_SEED.publishers.map((p) => [p.id, p.trustTier]));

function shares(preset: PresetName, config: PresetConfig) {
  const kept = PRESETS[preset];
  PRESETS[preset] = config;
  try {
    return exposureShares(rankClusters({ clusters, storiesById, preset, trustTierBySource, now }).items, clusterById, (i) => storiesById.get(i.storyId)?.sourceId);
  } finally {
    PRESETS[preset] = kept;
  }
}
const readout = (preset: PresetName, before: PresetConfig, after: PresetConfig) => compareExposure(shares(preset, before), shares(preset, after), defaultExperimentTemplate().guardrails);
const show = (preset: string, r: FairnessReadout) => console.log(`${preset}: ${r.breaches.length ? r.breaches.join("; ") : "within limits"} (outlets ${r.current.effectiveOutlets} to ${r.trial.effectiveOutlets})`);

console.log(`${stories.length} stories in ${clusters.length} groups`);
const tried = arg("--try");
if (tried) {
  const { preset, weights } = JSON.parse(tried) as { preset: PresetName; weights: PresetConfig["weights"] };
  show(preset, readout(preset, PRESETS[preset], { ...PRESETS[preset], weights }));
} else {
  const saved = existsSync(FILE) ? (JSON.parse(readFileSync(FILE, "utf8")) as { presetVersion: string; presets: Record<string, PresetConfig> }) : null;
  const readouts: Record<string, unknown> = {};
  for (const [name, config] of Object.entries(PRESETS)) {
    const before = saved?.presets[name];
    if (!before || JSON.stringify(before) === JSON.stringify(config)) continue;
    const r = readout(name as PresetName, before, config);
    show(name, r);
    readouts[name] = { from: saved!.presetVersion, ...r, accepted: null };
  }
  if (!Object.keys(readouts).length) console.log("No preset changed since the last readout");
  if (process.argv.includes("--write")) writeFileSync(FILE, `${JSON.stringify({ presetVersion: PRESET_VERSION, stories: stories.length, groups: clusters.length, storiesUntil: now.toISOString(), presets: PRESETS, readouts }, null, 2)}\n`);
}
