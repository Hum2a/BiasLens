/**
 * Dedupe backfill batches, duplicate-rate dashboards per source and borderline labelled-pair
 * maintenance (PRJ-5626). Deterministic/resumable/offline.
 */
import { canonicalizeUrl } from "./dedupe";

export const DEDUPE_BACKFILL_VERSION = "dedupe-backfill-v1";
export const DEDUPE_METRICS_VERSION = "dedupe-metrics-v1";

export interface DedupeArticleInput {
  id: string;
  sourceId: string;
  url?: string | null;
  title: string;
  excerpt?: string | null;
  publishedAt?: string | null;
}

export interface DedupeBackfillCheckpoint {
  version: string;
  nextOffset: number;
  processed: number;
  errors: number;
  batches: number;
  duplicatePairs: { idA: string; idB: string; reason: "canonical_url" | "normalised_title" }[];
  errorIds: string[];
  seenUrl?: Record<string, string>;
  seenTitle?: Record<string, string>;
}

export function createDedupeBackfillCheckpoint(): DedupeBackfillCheckpoint {
  return { version: DEDUPE_BACKFILL_VERSION, nextOffset: 0, processed: 0, errors: 0, batches: 0, duplicatePairs: [], errorIds: [], seenUrl: {}, seenTitle: {} };
}

function normTitle(t: string): string {
  return String(t ?? "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

/** Run one resumable dedupe backfill batch; invalid records increment error count without aborting. */
export function runDedupeBackfillBatch(input: {
  articles: DedupeArticleInput[];
  checkpoint?: DedupeBackfillCheckpoint;
  batchSize?: number;
  sinceCheckpointOnly?: boolean;
}): { checkpoint: DedupeBackfillCheckpoint; batch: { index: number; startOffset: number; endOffset: number; processedIds: string[]; newPairs: { idA: string; idB: string; reason: "canonical_url" | "normalised_title" }[]; errors: string[] }; done: boolean; progress: { processed: number; total: number; offset: number; nextOffset: number; percent: number; errors: number }; duplicatesFound: number } {
  const cp: DedupeBackfillCheckpoint = input.checkpoint ? JSON.parse(JSON.stringify(input.checkpoint)) : createDedupeBackfillCheckpoint();
  const batchSize = Math.max(1, Math.min(500, Math.floor(Number(input.batchSize ?? 50) || 50)));
  const start = cp.nextOffset;
  const end = Math.min(input.articles.length, start + batchSize);
  const seenUrl = new Map<string, string>(Object.entries(cp.seenUrl ?? {}));
  const seenTitle = new Map<string, string>(Object.entries(cp.seenTitle ?? {}));
  const newPairs: { idA: string; idB: string; reason: "canonical_url" | "normalised_title" }[] = [];
  const processedIds: string[] = [];
  const errors: string[] = [];
  for (let i = start; i < end; i++) {
    const a = input.articles[i];
    if (!a || !a.id || !a.sourceId || !a.title?.trim()) {
      const eid = a?.id || `index:${i}`;
      errors.push(eid);
      cp.errors++;
      cp.errorIds.push(eid);
      continue;
    }
    processedIds.push(a.id);
    cp.processed++;
    const urlKey = a.url ? canonicalizeUrl(a.url) : null;
    const titleKey = normTitle(a.title);
    if (urlKey && seenUrl.has(urlKey) && seenUrl.get(urlKey) !== a.id) {
      const pair = { idA: seenUrl.get(urlKey)!, idB: a.id, reason: "canonical_url" as const };
      if (!cp.duplicatePairs.some((p) => (p.idA === pair.idA && p.idB === pair.idB) || (p.idA === pair.idB && p.idB === pair.idA))) {
        cp.duplicatePairs.push(pair);
        newPairs.push(pair);
      }
    } else if (urlKey && !seenUrl.has(urlKey)) seenUrl.set(urlKey, a.id);
    if (titleKey.length >= 8 && seenTitle.has(titleKey) && seenTitle.get(titleKey) !== a.id) {
      const pair = { idA: seenTitle.get(titleKey)!, idB: a.id, reason: "normalised_title" as const };
      if (!cp.duplicatePairs.some((p) => (p.idA === pair.idA && p.idB === pair.idB) || (p.idA === pair.idB && p.idB === pair.idA))) {
        cp.duplicatePairs.push(pair);
        newPairs.push(pair);
      }
    } else if (titleKey.length >= 8 && !seenTitle.has(titleKey)) seenTitle.set(titleKey, a.id);
  }
  cp.seenUrl = Object.fromEntries(seenUrl);
  cp.seenTitle = Object.fromEntries(seenTitle);
  cp.nextOffset = end;
  cp.batches++;
  const done = end >= input.articles.length;
  // Reset offset after done? Keep nextOffset=end; progress done true.
  return {
    checkpoint: cp,
    batch: { index: cp.batches, startOffset: start, endOffset: end, processedIds, newPairs, errors },
    done,
    progress: { processed: cp.processed, total: input.articles.length, offset: start, nextOffset: cp.nextOffset, percent: input.articles.length ? Math.round((Math.min(cp.nextOffset, input.articles.length) / input.articles.length) * 100) : 100, errors: cp.errors },
    duplicatesFound: cp.duplicatePairs.length,
  };
}

export interface LabelledDedupePair {
  idA: string;
  idB: string;
  label: "duplicate" | "not_duplicate";
  score?: number;
  labelledBy?: string;
  labelledAt?: string;
}

export interface DedupeMetricsDashboard {
  version: string;
  generatedAt: string;
  threshold: number;
  labelled: { total: number; duplicates: number; nonDuplicates: number; precision: number; recall: number; f1: number; truePositive: number; falsePositive: number; falseNegative: number; trueNegative: number };
  bySource: { sourceId: string; articles: number; duplicateArticles: number; duplicateRate: number; pairs: number }[];
  notes: string[];
}

function pairKey(a: string, b: string): string {
  return [a, b].sort().join("|");
}

/** Dashboard: duplicate-rate per source + precision/recall on labelled pair set for current threshold. */
export function buildDedupeMetricsDashboard(input: {
  articles: DedupeArticleInput[];
  duplicatePairs: { idA: string; idB: string }[];
  labelledPairs: LabelledDedupePair[];
  threshold?: number;
  now?: Date;
}): DedupeMetricsDashboard {
  const now = input.now ?? new Date();
  const threshold = Number.isFinite(Number(input.threshold)) ? Number(input.threshold) : 0.55;
  const dupPairKeys = new Set(input.duplicatePairs.map((p) => pairKey(p.idA, p.idB)));
  const dupIds = new Set<string>();
  for (const p of input.duplicatePairs) {
    dupIds.add(p.idA);
    dupIds.add(p.idB);
  }
  const bySourceMap = new Map<string, { articles: number; duplicateArticles: number; pairs: number }>();
  for (const a of input.articles) {
    const src = a.sourceId || "unknown";
    const cur = bySourceMap.get(src) ?? { articles: 0, duplicateArticles: 0, pairs: 0 };
    cur.articles++;
    if (dupIds.has(a.id)) cur.duplicateArticles++;
    bySourceMap.set(src, cur);
  }
  for (const p of input.duplicatePairs) {
    const src = input.articles.find((a) => a.id === p.idA)?.sourceId ?? input.articles.find((a) => a.id === p.idB)?.sourceId ?? "unknown";
    const cur = bySourceMap.get(src) ?? { articles: 0, duplicateArticles: 0, pairs: 0 };
    cur.pairs++;
    bySourceMap.set(src, cur);
  }
  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (const lp of input.labelledPairs) {
    const predictedDuplicate = dupPairKeys.has(pairKey(lp.idA, lp.idB));
    const actual = lp.label === "duplicate";
    if (predictedDuplicate && actual) tp++;
    else if (predictedDuplicate && !actual) fp++;
    else if (!predictedDuplicate && actual) fn++;
    else tn++;
  }
  const precision = tp + fp > 0 ? Math.round((tp / (tp + fp)) * 10000) / 10000 : 0;
  const recall = tp + fn > 0 ? Math.round((tp / (tp + fn)) * 10000) / 10000 : 0;
  const f1 = precision + recall > 0 ? Math.round(((2 * precision * recall) / (precision + recall)) * 10000) / 10000 : 0;
  return {
    version: DEDUPE_METRICS_VERSION,
    generatedAt: now.toISOString(),
    threshold,
    labelled: { total: input.labelledPairs.length, duplicates: input.labelledPairs.filter((l) => l.label === "duplicate").length, nonDuplicates: input.labelledPairs.filter((l) => l.label === "not_duplicate").length, precision, recall, f1, truePositive: tp, falsePositive: fp, falseNegative: fn, trueNegative: tn },
    bySource: [...bySourceMap.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([sourceId, v]) => ({ sourceId, articles: v.articles, duplicateArticles: v.duplicateArticles, duplicateRate: v.articles ? Math.round((v.duplicateArticles / v.articles) * 10000) / 10000 : 0, pairs: v.pairs })),
    notes: ["Dashboard shows duplicate rate per source + precision/recall/F1 on the growing labelled pair set after every threshold change.", "Smoke/borderline pairs should be human-labelled; never auto-label as ground truth."],
  };
}

/** Sample borderline-score pairs for human labelling (closest to threshold first). */
export function selectBorderlinePairs(input: {
  scoredPairs: { idA: string; idB: string; score: number; existingLabel?: "duplicate" | "not_duplicate" | null }[];
  threshold?: number;
  margin?: number;
  limit?: number;
}): { idA: string; idB: string; score: number; distance: number }[] {
  const threshold = Number.isFinite(Number(input.threshold)) ? Number(input.threshold) : 0.55;
  const margin = Number.isFinite(Number(input.margin)) ? Math.max(0, Number(input.margin)) : 0.15;
  const limit = Math.max(1, Math.floor(Number(input.limit ?? 20) || 20));
  return input.scoredPairs
    .filter((p) => !p.existingLabel && Math.abs(p.score - threshold) <= margin)
    .map((p) => ({ idA: p.idA, idB: p.idB, score: p.score, distance: Math.round(Math.abs(p.score - threshold) * 10000) / 10000 }))
    .sort((a, b) => a.distance - b.distance || a.idA.localeCompare(b.idA) || a.idB.localeCompare(b.idB))
    .slice(0, limit);
}

/** Merge newly labelled pairs into maintained labelled-pair set, deduping by unordered pair key. */
export function maintainLabelledPairs(existing: LabelledDedupePair[], newlyLabelled: LabelledDedupePair[]): { pairs: LabelledDedupePair[]; added: number; updated: number; duplicatesIgnored: number } {
  const byKey = new Map<string, LabelledDedupePair>();
  for (const p of existing) byKey.set(pairKey(p.idA, p.idB), { ...p });
  let added = 0;
  let updated = 0;
  let duplicatesIgnored = 0;
  for (const p of newlyLabelled) {
    const k = pairKey(p.idA, p.idB);
    if (!p.idA || !p.idB || p.idA === p.idB) { duplicatesIgnored++; continue; }
    const canonical = { ...p, idA: p.idA < p.idB ? p.idA : p.idB, idB: p.idA < p.idB ? p.idB : p.idA };
    const prior = byKey.get(k);
    if (!prior) {
      byKey.set(k, canonical);
      added++;
    } else if (prior.label === canonical.label) {
      duplicatesIgnored++;
    } else {
      byKey.set(k, { ...prior, ...canonical });
      updated++;
    }
  }
  return { pairs: [...byKey.values()].sort((a, b) => pairKey(a.idA, a.idB).localeCompare(pairKey(b.idA, b.idB))), added, updated, duplicatesIgnored };
}
