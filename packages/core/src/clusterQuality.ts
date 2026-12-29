/**
 * Cluster quality evaluation with labelled gold story set: pairwise P/R/F1 + BCubed metrics,
 * per-topic and per-language slices, threshold/regression gates (PRJ-5640).
 */
import { pairwiseF1 } from "./evals";

export const CLUSTER_QUALITY_VERSION = "cluster-quality-v1";
export const CLUSTER_QUALITY_DEFAULT_THRESHOLDS = { pairwiseF1: 0.8, bcubedF1: 0.8 };
export const CLUSTER_QUALITY_DEFAULT_MAX_REGRESSION = 0.02;

export interface ClusterGoldItem {
  id: string;
  goldCluster: string;
  predictedCluster: string;
  topic: string;
  language: string;
}

export interface BcubedResult {
  precision: number;
  recall: number;
  f1: number;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

/** BCubed precision/recall/F1 for clustering (each item averages purity over its clusters). */
export function computeBcubed(items: { id: string; goldCluster: string; predictedCluster: string }[]): BcubedResult {
  if (!items.length) return { precision: 0, recall: 0, f1: 0 };
  const goldSize = new Map<string, number>();
  const predSize = new Map<string, number>();
  const pairCounts = new Map<string, number>(); // `${gold}|${pred}`
  for (const it of items) {
    goldSize.set(it.goldCluster, (goldSize.get(it.goldCluster) ?? 0) + 1);
    predSize.set(it.predictedCluster, (predSize.get(it.predictedCluster) ?? 0) + 1);
    const k = `${it.goldCluster}|${it.predictedCluster}`;
    pairCounts.set(k, (pairCounts.get(k) ?? 0) + 1);
  }
  let pSum = 0;
  let rSum = 0;
  for (const it of items) {
    const common = pairCounts.get(`${it.goldCluster}|${it.predictedCluster}`) ?? 1;
    pSum += common / (predSize.get(it.predictedCluster) ?? 1);
    rSum += common / (goldSize.get(it.goldCluster) ?? 1);
  }
  const precision = round4(pSum / items.length);
  const recall = round4(rSum / items.length);
  const f1 = precision + recall > 0 ? round4((2 * precision * recall) / (precision + recall)) : 0;
  return { precision, recall, f1 };
}

export interface ClusterQualitySlice {
  key: string;
  count: number;
  pairwiseF1: number;
  bcubedF1: number;
  pairwisePrecision: number;
  pairwiseRecall: number;
}

export interface ClusterQualityReport {
  version: string;
  generatedAt: string;
  datasetVersion: string;
  total: number;
  pairwise: { precision: number; recall: number; f1: number; threshold: number };
  bcubed: BcubedResult & { threshold: number };
  byTopic: ClusterQualitySlice[];
  byLanguage: ClusterQualitySlice[];
  thresholds: { pairwiseF1: number; bcubedF1: number };
  maxRegression: number;
  baseline: { pairwiseF1: number; bcubedF1: number } | null;
  failures: { code: "threshold" | "regression" | "missing_dataset"; metric: string; current: number; threshold: number | null; baseline: number | null; delta: number | null; message: string }[];
  gate: { passed: boolean; blocked: boolean };
  provenance: { version: string; rule: string; datasetVersion: string; inputHash: string };
  notes: string[];
}

function evalSlice(key: string, items: ClusterGoldItem[]): ClusterQualitySlice {
  const predicted: Record<string, string> = {};
  for (const it of items) predicted[it.id] = it.predictedCluster;
  const pw = pairwiseF1(items.map((it) => ({ key: it.id, goldCluster: it.goldCluster })), predicted);
  const bc = computeBcubed(items);
  return { key, count: items.length, pairwiseF1: round4(pw.f1), bcubedF1: bc.f1, pairwisePrecision: round4(pw.precision), pairwiseRecall: round4(pw.recall) };
}

/** Evaluate gold set with pairwise + BCubed metrics, slices and optional baseline regression gates. */
export function evaluateClusterQuality(input: {
  items: ClusterGoldItem[];
  datasetVersion?: string;
  thresholds?: Partial<{ pairwiseF1: number; bcubedF1: number }>;
  maxRegression?: number;
  baseline?: { pairwiseF1: number; bcubedF1: number } | null;
  now?: Date;
}): ClusterQualityReport {
  const now = input.now ?? new Date();
  const thresholds = { ...CLUSTER_QUALITY_DEFAULT_THRESHOLDS, ...(input.thresholds ?? {}) };
  const maxRegression = Number.isFinite(Number(input.maxRegression)) ? Math.max(0, Number(input.maxRegression)) : CLUSTER_QUALITY_DEFAULT_MAX_REGRESSION;
  const items = input.items.slice().sort((a, b) => a.id.localeCompare(b.id));
  const predicted: Record<string, string> = {};
  for (const it of items) predicted[it.id] = it.predictedCluster;
  const pw = pairwiseF1(items.map((it) => ({ key: it.id, goldCluster: it.goldCluster })), predicted);
  const bc = computeBcubed(items);
  const group = (field: "topic" | "language"): ClusterQualitySlice[] => {
    const keys = [...new Set(items.map((it) => it[field]))].sort();
    return keys.map((k) => evalSlice(k, items.filter((it) => it[field] === k)));
  };
  const failures: ClusterQualityReport["failures"] = [];
  if (!items.length) failures.push({ code: "missing_dataset", metric: "items", current: 0, threshold: 1, baseline: null, delta: null, message: "No gold cluster items supplied" });
  if (round4(pw.f1) < thresholds.pairwiseF1) failures.push({ code: "threshold", metric: "pairwiseF1", current: round4(pw.f1), threshold: thresholds.pairwiseF1, baseline: null, delta: null, message: `Pairwise F1 ${round4(pw.f1)} below ${thresholds.pairwiseF1}` });
  if (bc.f1 < thresholds.bcubedF1) failures.push({ code: "threshold", metric: "bcubedF1", current: bc.f1, threshold: thresholds.bcubedF1, baseline: null, delta: null, message: `BCubed F1 ${bc.f1} below ${thresholds.bcubedF1}` });
  const baseline = input.baseline ?? null;
  if (baseline) {
    for (const [metric, current, base] of [["pairwiseF1", round4(pw.f1), baseline.pairwiseF1], ["bcubedF1", bc.f1, baseline.bcubedF1]] as const) {
      const delta = round4(current - base);
      if (delta < -maxRegression - 1e-12) failures.push({ code: "regression", metric, current, threshold: null, baseline: base, delta, message: `${metric} regressed ${Math.abs(delta)} vs baseline ${base} (max ${maxRegression})` });
    }
  }
  const ds = input.datasetVersion ?? "cluster-gold-v1";
  return {
    version: CLUSTER_QUALITY_VERSION,
    generatedAt: now.toISOString(),
    datasetVersion: ds,
    total: items.length,
    pairwise: { precision: round4(pw.precision), recall: round4(pw.recall), f1: round4(pw.f1), threshold: thresholds.pairwiseF1 },
    bcubed: { ...bc, threshold: thresholds.bcubedF1 },
    byTopic: group("topic"),
    byLanguage: group("language"),
    thresholds,
    maxRegression,
    baseline,
    failures,
    gate: { passed: failures.length === 0, blocked: failures.length > 0 },
    provenance: { version: CLUSTER_QUALITY_VERSION, rule: "pairwise F1 + BCubed P/R/F1 per topic and language; threshold + baseline regression gate", datasetVersion: ds, inputHash: `${ds}|${items.length}|${items.slice(0, 3).map((i) => i.id).join(",")}` },
    notes: ["Gold set and harness run in CI; deliberately degraded predicted labels fail the gate.", "Metrics reported per topic and language; datasetVersion cited in report."],
  };
}
