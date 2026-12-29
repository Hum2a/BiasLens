/**
 * Correction/override feedback loops into versioned gold/training datasets and the
 * stratified golden dataset programme with inter-rater statistics (PRJ-5723, PRJ-5713).
 * Privacy: editorial public metadata only; adjudication examples require explicit consent.
 */
import { hashText64 } from "./memeDedupe";
import type { CorrectionRecord } from "./corrections";
import type { LabelOverrideRecord } from "./overrides";

export const FEEDBACK_DATASET_VERSION = "feedback-dataset-v1";
export const GOLD_DATASET_VERSION = "gold-dataset-v1";

export interface FeedbackAdjudicationInput {
  id: string;
  task: string;
  storyId?: string | null;
  clusterId?: string | null;
  inputText?: string | null;
  originalLabel?: unknown;
  correctedLabel: unknown;
  adjudicatedAt: string;
  reviewer: string;
  /** Explicit consent required to export an adjudication as a training example. */
  consent: boolean;
}

export interface FeedbackDatasetExample {
  exampleId: string;
  task: string;
  input: { storyId: string | null; clusterId: string | null; text: string | null };
  label: unknown;
  originalLabel: unknown;
  sourceType: "correction" | "label_override" | "adjudication";
  sourceId: string;
  dedupeKey: string;
  consent: { basis: "public_editorial_metadata" | "explicit_consent"; confirmed: boolean };
  provenance: { version: string; rule: string; createdAt: string; author: string; reviewer: string | null };
  confidence: number;
  status: "gold_label" | "training_candidate";
}

export interface FeedbackDatasetExport {
  version: string;
  datasetVersion: string;
  generatedAt: string;
  sourceCounts: { corrections: number; overrides: number; adjudications: number };
  examples: FeedbackDatasetExample[];
  rejected: { sourceId: string; reason: string }[];
  stats: { total: number; included: number; duplicateExamples: string[]; rejected: number; byTask: Record<string, number>; bySourceType: Record<string, number> };
  manifest: { checksum: string; provenance: { version: string; rule: string; inputs: string }; evalHarnessCitation: string };
  notes: string[];
}

function stableValue(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return `[${v.map(stableValue).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stableValue(o[k])}`).join(",")}}`;
}

/** Export corrections, label overrides and consented adjudications as deduplicated labelled examples. */
export function buildFeedbackDataset(input: {
  datasetVersion?: string;
  corrections?: CorrectionRecord[];
  overrides?: LabelOverrideRecord[];
  adjudications?: FeedbackAdjudicationInput[];
  now?: Date;
}): FeedbackDatasetExport {
  const now = input.now ?? new Date();
  const datasetVersion = input.datasetVersion?.trim() || "dataset-v1";
  const examples: FeedbackDatasetExample[] = [];
  const rejected: { sourceId: string; reason: string }[] = [];
  const candidates: Omit<FeedbackDatasetExample, "exampleId" | "dedupeKey">[] = [];
  for (const c of input.corrections ?? []) {
    if (!c.id || (!c.clusterId && !c.storyId)) {
      rejected.push({ sourceId: c.id || "unknown-correction", reason: "missing_cluster_or_story" });
      continue;
    }
    candidates.push({
      task: `correction_${c.type}`,
      input: { storyId: c.storyId ?? null, clusterId: c.clusterId ?? null, text: c.correctedHeadline ?? c.originalHeadline ?? null },
      label: { correctedHeadline: c.correctedHeadline ?? null, correctionType: c.type, severity: c.severity, note: c.note.slice(0, 300) },
      originalLabel: { originalHeadline: c.originalHeadline ?? null },
      sourceType: "correction",
      sourceId: c.id,
      consent: { basis: "public_editorial_metadata", confirmed: true },
      provenance: { version: FEEDBACK_DATASET_VERSION, rule: "publisher-correction-to-example", createdAt: c.publishedAt || c.detectedAt, author: c.createdBy, reviewer: null },
      confidence: c.severity === "critical" ? 0.95 : c.severity === "major" ? 0.85 : 0.7,
      status: "gold_label",
    });
  }
  for (const o of input.overrides ?? []) {
    if (o.status === "revoked") {
      rejected.push({ sourceId: o.overrideId, reason: "revoked_override" });
      continue;
    }
    if (!o.storyId && !o.clusterId) {
      rejected.push({ sourceId: o.overrideId, reason: "missing_cluster_or_story" });
      continue;
    }
    candidates.push({
      task: o.targetType,
      input: { storyId: o.storyId ?? null, clusterId: o.clusterId ?? null, text: o.reason.slice(0, 200) },
      label: o.value,
      originalLabel: null,
      sourceType: "label_override",
      sourceId: o.overrideId,
      consent: { basis: "public_editorial_metadata", confirmed: true },
      provenance: { version: FEEDBACK_DATASET_VERSION, rule: "label-override-to-example", createdAt: o.createdAt, author: o.author, reviewer: null },
      confidence: 0.85,
      status: "gold_label",
    });
  }
  for (const a of input.adjudications ?? []) {
    if (a.consent !== true) {
      rejected.push({ sourceId: a.id, reason: "missing_consent" });
      continue;
    }
    if (!a.task || a.correctedLabel === undefined || (!a.storyId && !a.clusterId && !a.inputText)) {
      rejected.push({ sourceId: a.id, reason: "incomplete_adjudication" });
      continue;
    }
    candidates.push({
      task: a.task,
      input: { storyId: a.storyId ?? null, clusterId: a.clusterId ?? null, text: a.inputText?.slice(0, 280) ?? null },
      label: a.correctedLabel,
      originalLabel: a.originalLabel ?? null,
      sourceType: "adjudication",
      sourceId: a.id,
      consent: { basis: "explicit_consent", confirmed: true },
      provenance: { version: FEEDBACK_DATASET_VERSION, rule: "adjudication-to-example", createdAt: a.adjudicatedAt, author: a.reviewer, reviewer: a.reviewer },
      confidence: 0.9,
      status: "gold_label",
    });
  }
  const seen = new Set<string>();
  const duplicateExamples: string[] = [];
  for (const c of candidates) {
    const proj = { task: c.task, input: c.input, label: c.label };
    const dedupeKey = `${c.task}|${c.input.storyId ?? ""}|${c.input.clusterId ?? ""}|${hashText64(stableValue(proj)).slice(0, 16)}`;
    const exampleId = `ex_${hashText64(`${c.sourceType}|${c.sourceId}|${dedupeKey}`).slice(0, 16)}`;
    if (seen.has(dedupeKey)) {
      duplicateExamples.push(exampleId);
      continue;
    }
    seen.add(dedupeKey);
    examples.push({ exampleId, ...c, dedupeKey });
  }
  examples.sort((a, b) => a.task.localeCompare(b.task) || a.exampleId.localeCompare(b.exampleId));
  const byTask: Record<string, number> = {};
  const bySourceType: Record<string, number> = {};
  for (const e of examples) {
    byTask[e.task] = (byTask[e.task] ?? 0) + 1;
    bySourceType[e.sourceType] = (bySourceType[e.sourceType] ?? 0) + 1;
  }
  const checksum = hashText64(stableValue(examples.map((e) => ({ exampleId: e.exampleId, task: e.task, label: e.label, dedupeKey: e.dedupeKey }))));
  return {
    version: FEEDBACK_DATASET_VERSION,
    datasetVersion,
    generatedAt: now.toISOString(),
    sourceCounts: { corrections: (input.corrections ?? []).length, overrides: (input.overrides ?? []).length, adjudications: (input.adjudications ?? []).length },
    examples,
    rejected,
    stats: { total: candidates.length + rejected.length, included: examples.length, duplicateExamples, rejected: rejected.length, byTask, bySourceType },
    manifest: { checksum, provenance: { version: FEEDBACK_DATASET_VERSION, rule: "deterministic export; dedupe by task+input+label hash; consent enforced; no personal names intentionally added", inputs: `corrections:${(input.corrections ?? []).length},overrides:${(input.overrides ?? []).length},adjudications:${(input.adjudications ?? []).length}` }, evalHarnessCitation: `datasetVersion=${datasetVersion}` },
    notes: [
      "Correction exports are idempotent/re-runnable; duplicate examples are recorded and omitted.",
      "Adjudications without explicit consent are rejected and never exported.",
      "Every eval/build report should cite datasetVersion (evalHarnessCitation).",
    ],
  };
}

/** Measure accuracy on a corrected category before vs after incorporating corrected labels. */
export function evaluateCorrectionImprovement(input: {
  baselineLabels: Record<string, string>;
  correctedLabels: Record<string, string>;
  predictedLabels: Record<string, string>;
}): { before: { accuracy: number; correct: number; total: number }; after: { accuracy: number; correct: number; total: number }; delta: number; improved: boolean; categories: Record<string, { before: number; after: number; delta: number }> } {
  const ids = [...new Set([...Object.keys(input.predictedLabels), ...Object.keys(input.correctedLabels), ...Object.keys(input.baselineLabels)])].sort();
  let beforeCorrect = 0;
  let afterCorrect = 0;
  const cats: Record<string, { b: number; a: number; n: number }> = {};
  for (const id of ids) {
    const pred = input.predictedLabels[id];
    if (pred === undefined) continue;
    const goldBefore = input.baselineLabels[id] ?? input.correctedLabels[id];
    const goldAfter = input.correctedLabels[id] ?? input.baselineLabels[id];
    const b = pred === goldBefore ? 1 : 0;
    const a = pred === goldAfter ? 1 : 0;
    beforeCorrect += b;
    afterCorrect += a;
    const cat = goldAfter;
    const cur = cats[cat] ?? { b: 0, a: 0, n: 0 };
    cur.b += b;
    cur.a += a;
    cur.n += 1;
    cats[cat] = cur;
  }
  const total = ids.filter((id) => input.predictedLabels[id] !== undefined).length;
  const before = total ? Math.round((beforeCorrect / total) * 10000) / 10000 : 0;
  const after = total ? Math.round((afterCorrect / total) * 10000) / 10000 : 0;
  const categories: Record<string, { before: number; after: number; delta: number }> = {};
  for (const [k, v] of Object.entries(cats)) {
    const b = v.n ? Math.round((v.b / v.n) * 10000) / 10000 : 0;
    const a = v.n ? Math.round((v.a / v.n) * 10000) / 10000 : 0;
    categories[k] = { before: b, after: a, delta: Math.round((a - b) * 10000) / 10000 };
  }
  return { before: { accuracy: before, correct: beforeCorrect, total }, after: { accuracy: after, correct: afterCorrect, total }, delta: Math.round((after - before) * 10000) / 10000, improved: after > before, categories };
}

// ---------------- Golden labelled dataset programme (PRJ-5713) ----------------

export type GoldenTask = "clustering" | "claims" | "sentiment" | "topics" | "verdicts";

export interface GoldenDatasetItem {
  itemId: string;
  task: GoldenTask;
  topic: string;
  sourceId: string;
  language: string;
  difficulty: "easy" | "medium" | "hard";
  label: string;
  status?: "gold" | "candidate";
}

export interface GoldenRating {
  itemId: string;
  rater: string;
  task: GoldenTask;
  label: string;
}

export interface InterRaterStats {
  ratedItems: number;
  doubleRatedItems: number;
  singleRatedItems: number;
  percentAgreement: number | null;
  cohenKappa: number | null;
  labels: string[];
  perTask: Record<string, { doubleRatedItems: number; percentAgreement: number | null; cohenKappa: number | null }>;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

export function computeCohenKappa(pairs: [string, string][]): number | null {
  if (pairs.length === 0) return null;
  const labels = [...new Set(pairs.flat())].sort();
  const n = pairs.length;
  let agree = 0;
  for (const [a, b] of pairs) if (a === b) agree++;
  const po = agree / n;
  const countA = new Map<string, number>();
  const countB = new Map<string, number>();
  for (const [a, b] of pairs) {
    countA.set(a, (countA.get(a) ?? 0) + 1);
    countB.set(b, (countB.get(b) ?? 0) + 1);
  }
  let pe = 0;
  for (const l of labels) pe += ((countA.get(l) ?? 0) / n) * ((countB.get(l) ?? 0) / n);
  if (Math.abs(1 - pe) < 1e-12) return po === 1 ? 1 : 0;
  return round4((po - pe) / (1 - pe));
}

export function computeInterRaterStats(items: GoldenDatasetItem[], ratings: GoldenRating[]): InterRaterStats {
  const itemIds = new Set(items.map((i) => i.itemId));
  const byItem = new Map<string, GoldenRating[]>();
  for (const r of ratings) {
    if (!itemIds.has(r.itemId)) continue;
    const list = byItem.get(r.itemId) ?? [];
    if (list.some((x) => x.rater === r.rater)) continue; // one rating per rater/item
    list.push(r);
    byItem.set(r.itemId, list);
  }
  const pairs: [string, string][] = [];
  const perTaskPairs = new Map<string, [string, string][]>();
  let doubleRated = 0;
  for (const item of items) {
    const list = (byItem.get(item.itemId) ?? []).slice().sort((a, b) => a.rater.localeCompare(b.rater));
    if (list.length >= 2) {
      doubleRated++;
      const pair: [string, string] = [list[0].label, list[1].label];
      pairs.push(pair);
      const arr = perTaskPairs.get(item.task) ?? [];
      arr.push(pair);
      perTaskPairs.set(item.task, arr);
    }
  }
  const agreement = pairs.length ? round4(pairs.filter(([a, b]) => a === b).length / pairs.length) : null;
  const perTask: InterRaterStats["perTask"] = {};
  for (const task of [...new Set(items.map((i) => i.task))].sort()) {
    const arr = perTaskPairs.get(task) ?? [];
    perTask[task] = {
      doubleRatedItems: arr.length,
      percentAgreement: arr.length ? round4(arr.filter(([a, b]) => a === b).length / arr.length) : null,
      cohenKappa: computeCohenKappa(arr),
    };
  }
  return {
    ratedItems: byItem.size,
    doubleRatedItems: doubleRated,
    singleRatedItems: byItem.size - doubleRated,
    percentAgreement: agreement,
    cohenKappa: computeCohenKappa(pairs),
    labels: [...new Set(labelsFromPairs(pairs))].sort(),
    perTask,
  };
}
function labelsFromPairs(pairs: [string, string][]): string[] {
  return pairs.flat();
}

export interface GoldenDatasetRelease {
  version: string;
  datasetVersion: string;
  generatedAt: string;
  items: GoldenDatasetItem[];
  ratings: GoldenRating[];
  strata: { topics: string[]; sources: string[]; languages: string[]; difficulties: string[] };
  byTask: Record<string, number>;
  gaps: { taskMissing: GoldenTask[]; singleRatedItems: string[]; topicCoverage: Record<string, number> };
  interRater: InterRaterStats;
  manifest: { checksum: string; labellingGuidelinesVersion: string; doubleLabelTasks: string[]; evalHarnessCitation: string };
  provenance: { version: string; rule: string; inputs: { items: number; ratings: number } };
  notes: string[];
}

/** Build a versioned stratified golden dataset release with inter-rater stats and manifest. */
export function buildGoldenDatasetRelease(input: {
  datasetVersion?: string;
  items: GoldenDatasetItem[];
  ratings: GoldenRating[];
  now?: Date;
  guidelinesVersion?: string;
  expectedTasks?: GoldenTask[];
}): GoldenDatasetRelease {
  const now = input.now ?? new Date();
  const expectedTasks = input.expectedTasks ?? ["clustering", "claims", "sentiment", "topics", "verdicts"];
  const datasetVersion = input.datasetVersion?.trim() || GOLD_DATASET_VERSION;
  const items = input.items.slice().sort((a, b) => a.task.localeCompare(b.task) || a.itemId.localeCompare(b.itemId));
  const itemIds = new Set(items.map((i) => i.itemId));
  const ratings = input.ratings.filter((r) => itemIds.has(r.itemId)).slice().sort((a, b) => a.itemId.localeCompare(b.itemId) || a.rater.localeCompare(b.rater));
  const byTask: Record<string, number> = {};
  const topicCoverage: Record<string, number> = {};
  for (const it of items) {
    byTask[it.task] = (byTask[it.task] ?? 0) + 1;
    topicCoverage[it.topic] = (topicCoverage[it.topic] ?? 0) + 1;
  }
  const interRater = computeInterRaterStats(items, ratings);
  const doubleRatedIds = new Set(ratings.map((r) => r.itemId));
  const singleRatedItems = items.filter((i) => !doubleRatedIds.has(i.itemId)).map((i) => i.itemId);
  const gaps = { taskMissing: expectedTasks.filter((t) => !byTask[t]), singleRatedItems, topicCoverage };
  const checksum = hashText64(stableValue({ items: items.map((i) => [i.itemId, i.task, i.label]), ratings: ratings.map((r) => [r.itemId, r.rater, r.label]) }));
  return {
    version: GOLD_DATASET_VERSION,
    datasetVersion,
    generatedAt: now.toISOString(),
    items,
    ratings,
    strata: {
      topics: [...new Set(items.map((i) => i.topic))].sort(),
      sources: [...new Set(items.map((i) => i.sourceId))].sort(),
      languages: [...new Set(items.map((i) => i.language))].sort(),
      difficulties: [...new Set(items.map((i) => i.difficulty))].sort(),
    },
    byTask,
    gaps,
    interRater,
    manifest: { checksum, labellingGuidelinesVersion: input.guidelinesVersion ?? "labelling-guidelines-v1", doubleLabelTasks: ["sentiment", "topics", "verdicts"], evalHarnessCitation: `datasetVersion=${datasetVersion}` },
    provenance: { version: GOLD_DATASET_VERSION, rule: "stratified sampling by topic/source/language/difficulty; double-labelling for subjective tasks; deterministic checksum; dataset version cited in eval reports", inputs: { items: items.length, ratings: ratings.length } },
    notes: [
      "Gold sets cover clustering, claims, sentiment, topics and verdicts; double-label subjective tasks and report Cohen's kappa/percent agreement.",
      "Single-rated items are listed in gaps.singleRatedItems; missing tasks are in gaps.taskMissing.",
      "Publish datasetVersion in every eval report (evalHarnessCitation).",
    ],
  };
}
