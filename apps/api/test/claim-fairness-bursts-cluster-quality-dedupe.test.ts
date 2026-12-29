import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  CLAIM_FAIRNESS_VERSION,
  resolveClaimFairnessPolicy,
  assessClaimFairness,
  simulateClaimFairnessDay,
} from "@biaslens/shared";
import {
  BURST_DETECTION_VERSION,
  resolveBurstPolicy,
  evaluateBreakingBursts,
  CLUSTER_QUALITY_VERSION,
  computeBcubed,
  evaluateClusterQuality,
  DEDUPE_BACKFILL_VERSION,
  DEDUPE_METRICS_VERSION,
  createDedupeBackfillCheckpoint,
  runDedupeBackfillBatch,
  buildDedupeMetricsDashboard,
  selectBorderlinePairs,
  maintainLabelledPairs,
  type ClusterGoldItem,
  type DedupeArticleInput,
} from "@biaslens/core";
import { createSandbox, SANDBOX_NOW_ISO } from "../src/sandbox";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const NOW = new Date(SANDBOX_NOW_ISO);
const load = (f: string) => JSON.parse(readFileSync(path.join(root, "fixtures/evals", f), "utf8"));

describe("Claim fairness / anti-starvation (PRJ-5877)", () => {
  it("supports config toggle, penalties for over-represented agents and even 3-agent simulation", () => {
    expect(CLAIM_FAIRNESS_VERSION).toBe("claim-fairness-v1");
    expect(resolveClaimFairnessPolicy({})).toMatchObject({ enabled: false, windowHours: 24, tolerance: 0.25, penaltyWeight: 15, roundRobin: true });
    expect(resolveClaimFairnessPolicy({ CLAIM_FAIRNESS_ENABLED: "true", CLAIM_FAIRNESS_WINDOW_HOURS: "12", CLAIM_FAIRNESS_TOLERANCE: "0.5", CLAIM_FAIRNESS_PENALTY_WEIGHT: "20", CLAIM_FAIRNESS_ROUND_ROBIN: "false" })).toMatchObject({ enabled: true, windowHours: 12, tolerance: 0.5, penaltyWeight: 20, roundRobin: false });
    expect(resolveClaimFairnessPolicy({ CLAIM_FAIRNESS_TOLERANCE: "9", CLAIM_FAIRNESS_PENALTY_WEIGHT: "-5" })).toMatchObject({ tolerance: 1, penaltyWeight: 0, windowHours: 24 });
    const history = [
      { agent: "a", at: "2026-12-28T10:00:00Z" },
      { agent: "a", at: "2026-12-28T10:10:00Z" },
      { agent: "a", at: "2026-12-28T10:20:00Z" },
      { agent: "b", at: "2026-12-28T10:30:00Z" },
      { agent: "old", at: "2026-12-20T10:00:00Z" },
    ];
    const disabled = assessClaimFairness({ agent: "a", candidates: ["a", "b", "c"], history, now: NOW });
    expect(disabled).toMatchObject({ enabled: false, totalWindowPicks: 4, picksByAgent: { a: 3, b: 1, c: 0 }, desiredPicks: 1.33, overrepresented: true, scoreAdjustment: 0, nextPreferredAgent: null });
    expect(disabled.reasons).toEqual(["fairness_disabled"]);
    const policy = resolveClaimFairnessPolicy({ CLAIM_FAIRNESS_ENABLED: "true" });
    const enabled = assessClaimFairness({ agent: "a", candidates: ["a", "b", "c"], history, now: NOW, policy });
    expect(enabled).toMatchObject({ enabled: true, deltaFromDesired: 1.67, overrepresented: true, nextPreferredAgent: "c" });
    expect(enabled.scoreAdjustment).toBeLessThan(0);
    expect(enabled.scoreAdjustment).toBeGreaterThanOrEqual(-15);
    expect(enabled.reasons[0]).toContain("agent_picked_3");
    const under = assessClaimFairness({ agent: "c", candidates: ["a", "b", "c"], history, now: NOW, policy });
    expect(under).toMatchObject({ overrepresented: false, scoreAdjustment: 0, deltaFromDesired: -1.33 });
    expect(under.reasons).toEqual(["within_fair_share"]);
    const empty = assessClaimFairness({ agent: "a", candidates: ["a", "b"], history: [], now: NOW, policy });
    expect(empty).toMatchObject({ totalWindowPicks: 0, desiredPicks: 0, overrepresented: false, scoreAdjustment: 0 });

    const stories = ["s1", "s2", "s3", "s4", "s5", "s6"];
    const fair = simulateClaimFairnessDay({ agents: ["agent-c", "agent-a", "agent-b"], storyIds: stories, totalPicks: 9, now: NOW, policy });
    expect(fair).toMatchObject({ version: CLAIM_FAIRNESS_VERSION, generatedAt: NOW.toISOString(), fairnessApplied: true, picksByAgent: { "agent-a": 3, "agent-b": 3, "agent-c": 3 }, minPicks: 3, maxPicks: 3, spread: 0, relativeSpread: 0, withinTolerance: true });
    expect(fair.picks.map((p) => p.agent)).toEqual(["agent-a", "agent-b", "agent-c", "agent-a", "agent-b", "agent-c", "agent-a", "agent-b", "agent-c"]);
    expect(fair.picks[0]).toMatchObject({ order: 1, agent: "agent-a", storyId: "s1", at: NOW.toISOString() });
    const starved = simulateClaimFairnessDay({ agents: ["agent-c", "agent-a", "agent-b"], storyIds: stories, totalPicks: 9, now: NOW, policy: resolveClaimFairnessPolicy({}) });
    expect(starved).toMatchObject({ fairnessApplied: false, picksByAgent: { "agent-a": 9, "agent-b": 0, "agent-c": 0 }, spread: 9, withinTolerance: true });
    expect(() => simulateClaimFairnessDay({ agents: [], storyIds: stories, totalPicks: 1 })).toThrow(/agents and storyIds are required/);
  });
});

describe("Breaking-news burst detection (PRJ-5637)", () => {
  const mk = (offsetMin: number, sourceId: string, id: string) => ({ id, sourceId, publishedAt: new Date(NOW.getTime() - offsetMin * 60_000).toISOString() });
  it("promotes >=3 independent sources above baseline, blocks single-source spam and decays automatically", () => {
    expect(BURST_DETECTION_VERSION).toBe("burst-detection-v1");
    expect(resolveBurstPolicy({})).toMatchObject({ windowMinutes: 30, minIndependentSources: 3, baselineArticlesPerHour: 2, baselineMultiplier: 2, decayMinutes: 120, minBurstScore: 50 });
    expect(resolveBurstPolicy({ BURST_WINDOW_MINUTES: "15", BURST_MIN_SOURCES: "4", BURST_DECAY_MINUTES: "60" })).toMatchObject({ windowMinutes: 15, minIndependentSources: 4, decayMinutes: 60 });
    const result = evaluateBreakingBursts({
      clusters: [
        { clusterId: "cl_burst", topic: "world", articles: [mk(25, "bbc", "a1"), mk(15, "guardian", "a2"), mk(5, "ap", "a3")] },
        { clusterId: "cl_spam", topic: "world", articles: [mk(25, "spam", "b1"), mk(20, "spam", "b2"), mk(15, "spam", "b3"), mk(5, "spam", "b4")] },
        { clusterId: "cl_two", topic: "world", articles: [mk(25, "bbc", "c1"), mk(5, "guardian", "c2")] },
        { clusterId: "cl_old", topic: "world", articles: [mk(45, "bbc", "d1"), mk(40, "guardian", "d2"), mk(35, "ap", "d3")] },
      ],
      now: NOW,
    });
    expect(result).toMatchObject({ version: BURST_DETECTION_VERSION, generatedAt: NOW.toISOString(), promotedClusterIds: ["cl_burst"] });
    const burst = result.assessments.find((a) => a.clusterId === "cl_burst")!;
    expect(burst).toMatchObject({ promoted: true, lifecycle: "breaking", independentSources: 3, sourceIds: ["ap", "bbc", "guardian"], articleCountInWindow: 3, decayed: false });
    expect(burst.burstScore).toBeGreaterThanOrEqual(50);
    expect(burst.firstSeenAt).toBe(mk(25, "bbc", "a1").publishedAt);
    expect(burst.promotedAt).toBe(mk(25, "bbc", "a1").publishedAt);
    expect(burst.expiresAt).toBe(new Date(Date.parse(mk(25, "bbc", "a1").publishedAt) + 120 * 60_000).toISOString());
    expect(burst.reasons.join(" ")).toContain("independent_sources_3>=3");
    expect(burst.provenance.ruleVersion).toContain("independent-source");
    const spam = result.assessments.find((a) => a.clusterId === "cl_spam")!;
    expect(spam).toMatchObject({ promoted: false, lifecycle: "normal", independentSources: 1, burstScore: 59 });
    expect(spam.reasons).toContain("single_source_spam_blocked");
    expect(result.assessments.find((a) => a.clusterId === "cl_two")!.reasons).toContain("insufficient_independent_sources");
    const old = result.assessments.find((a) => a.clusterId === "cl_old")!;
    expect(old).toMatchObject({ promoted: false, independentSources: 0, articleCountInWindow: 0 });
    // High topic baseline blocks promotion.
    const highBase = evaluateBreakingBursts({ clusters: [{ clusterId: "cl_burst", topic: "slow", articles: [mk(25, "bbc", "a1"), mk(15, "guardian", "a2"), mk(5, "ap", "a3")] }], now: NOW, topicBaselinePerHour: { slow: 100 } });
    expect(highBase.assessments[0]).toMatchObject({ promoted: false });
    expect(highBase.assessments[0].reasons).toContain("below_topic_baseline_multiplier");
    // Decay: short decay with articles still in window -> decayed, not promoted.
    const decayed = evaluateBreakingBursts({ clusters: [{ clusterId: "cl_burst", topic: "world", articles: [mk(25, "bbc", "a1"), mk(15, "guardian", "a2"), mk(5, "ap", "a3")] }], now: NOW, env: { BURST_DECAY_MINUTES: "10" } });
    expect(decayed.assessments[0]).toMatchObject({ promoted: false, lifecycle: "decayed", decayed: true });
    expect(decayed.assessments[0].reasons).toContain("burst_promotion_decayed");
    // Excluded article retracts source -> no promotion; deterministic rerun.
    const excluded = evaluateBreakingBursts({ clusters: [{ clusterId: "cl_burst", topic: "world", articles: [mk(25, "bbc", "a1"), mk(15, "guardian", "a2"), mk(5, "ap", "a3")] }], now: NOW, excludeArticleIds: ["a3"] });
    expect(excluded.promotedClusterIds).toEqual([]);
    expect(evaluateBreakingBursts({ clusters: [{ clusterId: "cl_burst", topic: "world", articles: [mk(25, "bbc", "a1"), mk(15, "guardian", "a2"), mk(5, "ap", "a3")] }], now: NOW })).toEqual(evaluateBreakingBursts({ clusters: [{ clusterId: "cl_burst", topic: "world", articles: [mk(25, "bbc", "a1"), mk(15, "guardian", "a2"), mk(5, "ap", "a3")] }], now: NOW }));
  });
});

describe("Cluster quality evaluation with gold story set (PRJ-5640)", () => {
  const fixture = load("cluster-gold.json") as { version: string; items: ClusterGoldItem[] };
  it("computes pairwise/BCubed metrics and per-topic/language slices with gate failures", () => {
    expect(CLUSTER_QUALITY_VERSION).toBe("cluster-quality-v1");
    expect(computeBcubed([{ id: "1", goldCluster: "g1", predictedCluster: "p1" }, { id: "2", goldCluster: "g1", predictedCluster: "p1" }])).toEqual({ precision: 1, recall: 1, f1: 1 });
    const split = computeBcubed([{ id: "1", goldCluster: "g1", predictedCluster: "p1" }, { id: "2", goldCluster: "g1", predictedCluster: "p2" }]);
    expect(split).toEqual({ precision: 1, recall: 0.5, f1: 0.6667 });
    expect(computeBcubed([])).toEqual({ precision: 0, recall: 0, f1: 0 });
    const report = evaluateClusterQuality({ items: fixture.items, datasetVersion: fixture.version, now: NOW });
    expect(report).toMatchObject({ version: CLUSTER_QUALITY_VERSION, generatedAt: NOW.toISOString(), datasetVersion: "cluster-gold-v1", total: 8, gate: { passed: true, blocked: false }, failures: [] });
    expect(report.pairwise).toMatchObject({ precision: 1, recall: 1, f1: 1, threshold: 0.8 });
    expect(report.bcubed).toMatchObject({ precision: 1, recall: 1, f1: 1, threshold: 0.8 });
    expect(report.byTopic.map((s) => s.key)).toEqual(["business", "politics", "sport", "weird"]);
    expect(report.byLanguage.map((s) => s.key)).toEqual(["en", "fr"]);
    expect(report.byLanguage.find((s) => s.key === "fr")).toMatchObject({ count: 2, pairwiseF1: 1, bcubedF1: 1 });
    const degraded = fixture.items.map((i) => ({ ...i }));
    degraded[1].predictedCluster = "river_plan";
    const bad = evaluateClusterQuality({ items: degraded, datasetVersion: fixture.version, now: NOW, baseline: { pairwiseF1: 1, bcubedF1: 1 } });
    expect(bad.gate).toMatchObject({ passed: false, blocked: true });
    expect(bad.failures.map((f) => f.code)).toEqual(expect.arrayContaining(["threshold", "regression"]));
    expect(evaluateClusterQuality({ items: [], now: NOW }).failures[0].code).toBe("missing_dataset");
    expect(evaluateClusterQuality({ items: fixture.items.filter((i) => i.topic === "sport"), now: NOW, thresholds: { pairwiseF1: 1, bcubedF1: 1 } }).gate.passed).toBe(true);
  });

  it("runs CLI baseline/report and simulated degradation fails with non-zero exit", () => {
    const pass = spawnSync(process.execPath, [path.join(root, "node_modules/tsx/dist/cli.mjs"), path.join(root, "scripts/cluster-quality.ts"), "--json"], { cwd: root, encoding: "utf8", timeout: 60_000 });
    expect(pass.status, pass.stderr).toBe(0);
    const parsed = JSON.parse(pass.stdout);
    expect(parsed.gate).toMatchObject({ passed: true, blocked: false });
    expect(parsed.failures).toEqual([]);
    expect(parsed.byTopic.length).toBe(4);
    expect(parsed.byLanguage.length).toBe(2);
    const fail = spawnSync(process.execPath, [path.join(root, "node_modules/tsx/dist/cli.mjs"), path.join(root, "scripts/cluster-quality.ts"), "--json", "--simulate-regression"], { cwd: root, encoding: "utf8", timeout: 60_000 });
    expect(fail.status).toBe(1);
    const failed = JSON.parse(fail.stdout);
    expect(failed.gate.passed).toBe(false);
    expect(failed.failures.map((f: any) => f.code)).toEqual(expect.arrayContaining(["threshold", "regression"]));
    const report = readFileSync(path.join(root, "docs/ops/CLUSTER_QUALITY_REPORT.md"), "utf8");
    for (const term of ["PRJ-5640", "cluster-quality-v1", "cluster-gold-v1", "PASS", "pairwise", "bcubed", "Per-topic slices", "business", "Per-language slices", "fr", "Gate failures"]) expect(report).toContain(term);
    const baseline = JSON.parse(readFileSync(path.join(root, "fixtures/evals/cluster-gold-baseline.json"), "utf8"));
    expect(baseline).toMatchObject({ version: CLUSTER_QUALITY_VERSION, pairwiseF1: 1, bcubedF1: 1 });
  });
});

describe("Dedupe backfill metrics and labelled-pair maintenance (PRJ-5626)", () => {
  const articles: DedupeArticleInput[] = [
    { id: "a1", sourceId: "s1", url: "https://example.test/news/river-plan?utm_source=rss", title: "Council approves river plan", excerpt: "x", publishedAt: "2026-12-28T10:00:00Z" },
    { id: "a2", sourceId: "s2", url: "https://example.test/news/river-plan", title: "River plan approved by council", excerpt: "y", publishedAt: "2026-12-28T10:05:00Z" },
    { id: "a3", sourceId: "s2", url: "https://other.test/river", title: "Council approves river plan!", excerpt: "z", publishedAt: "2026-12-28T10:10:00Z" },
    { id: "a4", sourceId: "s1", url: "https://example.test/news/clinic", title: "NHS opens new clinic", excerpt: "w", publishedAt: "2026-12-28T10:15:00Z" },
  ];
  it("runs resumable backfill batches with progress/errors and dedupes pairs", () => {
    expect(DEDUPE_BACKFILL_VERSION).toBe("dedupe-backfill-v1");
    const cp0 = createDedupeBackfillCheckpoint();
    expect(cp0).toMatchObject({ version: DEDUPE_BACKFILL_VERSION, nextOffset: 0, processed: 0, errors: 0, batches: 0, duplicatePairs: [] });
    const all = [...articles, { id: "bad", sourceId: "s1", title: "  " } as DedupeArticleInput];
    const b1 = runDedupeBackfillBatch({ articles: all, checkpoint: cp0, batchSize: 2 });
    expect(b1.done).toBe(false);
    expect(b1.batch).toMatchObject({ index: 1, startOffset: 0, endOffset: 2, processedIds: ["a1", "a2"] });
    expect(b1.batch.newPairs).toContainEqual({ idA: "a1", idB: "a2", reason: "canonical_url" });
    expect(b1.progress).toMatchObject({ processed: 2, total: 5, offset: 0, nextOffset: 2, percent: 40, errors: 0 });
    const b2 = runDedupeBackfillBatch({ articles: all, checkpoint: b1.checkpoint, batchSize: 2 });
    expect(b2.done).toBe(false);
    expect(b2.batch.processedIds).toEqual(["a3", "a4"]);
    expect(b2.batch.newPairs).toContainEqual({ idA: "a1", idB: "a3", reason: "normalised_title" });
    expect(b2.progress).toMatchObject({ processed: 4, nextOffset: 4, percent: 80, errors: 0 });
    const b3 = runDedupeBackfillBatch({ articles: all, checkpoint: b2.checkpoint, batchSize: 2 });
    expect(b3.done).toBe(true);
    expect(b3.batch.errors).toEqual(["bad"]);
    expect(b3.progress).toMatchObject({ processed: 4, total: 5, nextOffset: 5, percent: 100, errors: 1 });
    expect(b3.duplicatesFound).toBe(2);
    expect(b3.checkpoint.errorIds).toEqual(["bad"]);
    const rerun = runDedupeBackfillBatch({ articles: all, checkpoint: b3.checkpoint, batchSize: 2, sinceCheckpointOnly: true });
    expect(rerun.done).toBe(true);
    expect(rerun.batch.processedIds).toEqual([]);
    expect(rerun.duplicatesFound).toBe(2);
    expect(DEDUPE_METRICS_VERSION).toBe("dedupe-metrics-v1");
  });
  it("builds per-source duplicate-rate dashboard and labelled metrics; samples/merges pairs", () => {
    expect(DEDUPE_METRICS_VERSION).toBe("dedupe-metrics-v1");
    const duplicatePairs = [{ idA: "a1", idB: "a2" }, { idA: "a1", idB: "a3" }];
    const labelled = [
      { idA: "a1", idB: "a2", label: "duplicate" as const },
      { idA: "a1", idB: "a3", label: "duplicate" as const },
      { idA: "a1", idB: "a4", label: "not_duplicate" as const },
      { idA: "a2", idB: "a4", label: "not_duplicate" as const },
      { idA: "a2", idB: "a3", label: "duplicate" as const },
    ];
    const dash = buildDedupeMetricsDashboard({ articles, duplicatePairs, labelledPairs: labelled.slice(0, 4), threshold: 0.55, now: NOW });
    expect(dash).toMatchObject({ version: DEDUPE_METRICS_VERSION, generatedAt: NOW.toISOString(), threshold: 0.55 });
    expect(dash.labelled).toEqual({ total: 4, duplicates: 2, nonDuplicates: 2, precision: 1, recall: 1, f1: 1, truePositive: 2, falsePositive: 0, falseNegative: 0, trueNegative: 2 });
    expect(dash.bySource.find((s) => s.sourceId === "s1")).toMatchObject({ articles: 2, duplicateArticles: 1, duplicateRate: 0.5, pairs: 2 });
    expect(dash.bySource.find((s) => s.sourceId === "s2")).toMatchObject({ articles: 2, duplicateArticles: 2, duplicateRate: 1, pairs: 0 });
    const lower = buildDedupeMetricsDashboard({ articles, duplicatePairs: duplicatePairs.slice(0, 1), labelledPairs: labelled.slice(0, 4), threshold: 0.7, now: NOW });
    expect(lower.labelled).toMatchObject({ precision: 1, recall: 0.5, f1: 0.6667, falseNegative: 1 });
    expect(lower.notes.join(" ")).toContain("precision/recall/F1");
    const borderline = selectBorderlinePairs({ scoredPairs: [{ idA: "a1", idB: "a2", score: 0.56 }, { idA: "a1", idB: "a3", score: 0.9 }, { idA: "a2", idB: "a3", score: 0.5, existingLabel: "duplicate" }, { idA: "a2", idB: "a4", score: 0.72 }], threshold: 0.55, margin: 0.05, limit: 2 });
    expect(borderline).toEqual([{ idA: "a1", idB: "a2", score: 0.56, distance: 0.01 }]);
    const merged = maintainLabelledPairs(labelled.slice(0, 1), [
      { idA: "a1", idB: "a2", label: "duplicate" },
      { idA: "a2", idB: "a1", label: "not_duplicate" },
      { idA: "b1", idB: "b2", label: "duplicate" },
      { idA: "same", idB: "same", label: "duplicate" },
    ]);
    expect(merged).toMatchObject({ added: 1, updated: 1, duplicatesIgnored: 2 });
    expect(merged.pairs.find((p) => p.idA === "a1" && p.idB === "a2")?.label).toBe("not_duplicate");
    expect(merged.pairs).toHaveLength(2);
  });
});

describe("Fairness/bursts API and docs", () => {
  it("exposes policies/read endpoints and documents all modules", async () => {
    const sandbox = await createSandbox({ now: () => NOW });
    const fair = await sandbox.req("GET", "/api/v1/claims/fairness");
    expect(fair.status).toBe(200);
    expect(fair.json).toMatchObject({ version: CLAIM_FAIRNESS_VERSION, enabled: false, windowHours: 24, tolerance: 0.25, penaltyWeight: 15, endpoint: "GET /api/v1/claims/fairness" });
    expect(fair.json.notes.join(" ")).toContain("CLAIM_FAIRNESS_ENABLED=true");
    const bursts = await sandbox.req("GET", "/api/v1/bursts");
    expect(bursts.status).toBe(200);
    expect(bursts.json).toMatchObject({ version: BURST_DETECTION_VERSION, generatedAt: NOW.toISOString(), policy: { windowMinutes: 30, minIndependentSources: 3 }, endpoint: "GET /api/v1/bursts" });
    expect(Array.isArray(bursts.json.assessments)).toBe(true);
    const doc = readFileSync(path.join(root, "docs/ops/CLAIM_FAIRNESS_BURSTS_CLUSTER_QUALITY_DEDUPE.md"), "utf8");
    for (const term of ["PRJ-5877", "PRJ-5637", "PRJ-5640", "PRJ-5626", "claim-fairness-v1", "burst-detection-v1", "cluster-quality-v1", "dedupe-backfill-v1", "dedupe-metrics-v1", "resolveClaimFairnessPolicy", "assessClaimFairness", "simulateClaimFairnessDay", "GET /api/v1/claims/fairness", "GET /api/v1/bursts", "evaluateBreakingBursts", "BURST_DETECTION_VERSION", "evaluateClusterQuality", "computeBcubed", "npm run eval:clusters", "runDedupeBackfillBatch", "buildDedupeMetricsDashboard", "selectBorderlinePairs", "maintainLabelledPairs", "Limitations"]) expect(doc).toContain(term);
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    for (const term of ["PRJ-5877", "PRJ-5637", "PRJ-5640", "PRJ-5626", "claim-fairness-v1", "burst-detection-v1", "cluster-quality-v1", "dedupe-backfill-v1", "dedupe-metrics-v1", "CLAIM_FAIRNESS_BURSTS_CLUSTER_QUALITY_DEDUPE.md"]) expect(changelog).toContain(term);
    const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
    expect(pkg.scripts["eval:clusters"]).toContain("scripts/cluster-quality.ts");
  });
});
