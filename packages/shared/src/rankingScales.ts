/**
 * Canonical score normalisation contract across headline lengths, sources and topics,
 * plus score versioning/backfill policy for rubric/model/preset changes
 * (PRJ-5730, PRJ-5732). Deterministic, offline, explainable; no blended score.
 */
import { z } from "zod";

export const SCORE_SCALE_VERSION = "score-normalisation-v1";
export const SCORE_VERSIONING_VERSION = "score-versioning-v1";

export const SCORE_DIMENSIONS = ["bias", "virality", "memeability", "freshness", "risk", "diversity", "authority", "emotion", "valence", "arousal"] as const;
export type ScoreDimension = (typeof SCORE_DIMENSIONS)[number];

export const SCORE_LENGTH_SENSITIVITY: Record<ScoreDimension, number> = {
  bias: 0,
  virality: 0.15,
  memeability: 0.2,
  freshness: 0.05,
  risk: 0,
  diversity: 0,
  authority: 0,
  emotion: 0.1,
  valence: 0,
  arousal: 0.05,
};

export const SCORE_REFERENCE_LENGTH = 30;
export const SCORE_MAX_GROUP_ADJUSTMENT = 10;

export const ScoreObservationSchema = z.object({
  id: z.string().min(1).max(120),
  dimension: z.enum(SCORE_DIMENSIONS),
  raw: z.number().finite().min(0).max(100),
  headlineLength: z.number().int().min(1).max(500),
  sourceId: z.string().min(1).max(80).optional(),
  topic: z.string().min(1).max(80).optional(),
});
export type ScoreObservation = z.infer<typeof ScoreObservationSchema>;

export function validateScoreObservation(raw: unknown): { ok: true; value: ScoreObservation } | { ok: false; errors: string[] } {
  const parsed = ScoreObservationSchema.safeParse(raw);
  if (parsed.success) return { ok: true, value: parsed.data };
  return { ok: false, errors: parsed.error.issues.map((i) => `${i.path.join(".") || "observation"}: ${i.message}`) };
}

export const SCORE_SCALE_CONTRACT = {
  version: SCORE_SCALE_VERSION,
  range: [0, 100] as [number, number],
  rounding: 2,
  adjustments: ["source_mean_centering", "topic_mean_centering", "length_linear_adjustment"],
  lengthSensitivity: SCORE_LENGTH_SENSITIVITY,
  referenceLength: SCORE_REFERENCE_LENGTH,
  maxGroupAdjustment: SCORE_MAX_GROUP_ADJUSTMENT,
  tieBreak: "id_asc",
  noBlendedScore: true,
  semantics: [
    "All dimensions use a canonical 0..100 scale; higher means more of the named dimension (bias is signed lean -100..100 only in lean context and is not rescaled here).",
    "Source and topic adjustments subtract group mean deviation from the dimension global mean, clamped to +/-10 points.",
    "Headline length adjustment subtracts lengthSensitivity * (headlineLength - referenceLength).",
    "Normalised values are clamped 0..100 and rounded to 2 decimals; ranks are per dimension with deterministic id tie-break.",
    "Normalisation never blends dimensions; malformed observations are rejected by schema validation.",
  ],
};

export interface NormalisedScore {
  id: string;
  dimension: ScoreDimension;
  raw: number;
  normalised: number;
  adjustments: { source: number; topic: number; length: number; total: number };
  sourceId: string | null;
  topic: string | null;
  headlineLength: number;
  rank: number;
  provenance: { version: string; referenceLength: number; lengthSensitivity: number };
}

export interface ScoreNormalisationResult {
  version: string;
  generatedAt: string;
  contract: typeof SCORE_SCALE_CONTRACT;
  scores: NormalisedScore[];
  byDimension: Record<string, { count: number; meanRaw: number; meanNormalised: number; rankedIds: string[] }>;
  provenance: { version: string; rule: string; inputCount: number; referenceLength: number };
  notes: string[];
}

function round2(n: number): number {
  const r = Math.round(n * 100) / 100;
  return r === 0 ? 0 : r;
}
function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}
function mean(vals: number[]): number {
  return vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : 0;
}

/** Apply deterministic length/source/topic adjustments and rank within each dimension. */
export function normaliseScores(input: {
  observations: ScoreObservation[];
  referenceLength?: number;
  lengthSensitivity?: Partial<Record<ScoreDimension, number>>;
  maxGroupAdjustment?: number;
  now?: Date;
}): ScoreNormalisationResult {
  const now = input.now ?? new Date();
  const referenceLength = Number.isFinite(Number(input.referenceLength)) && Number(input.referenceLength) > 0 ? Number(input.referenceLength) : SCORE_REFERENCE_LENGTH;
  const maxAdj = Number.isFinite(Number(input.maxGroupAdjustment)) ? clamp(Number(input.maxGroupAdjustment), 0, 50) : SCORE_MAX_GROUP_ADJUSTMENT;
  const sensitivity = { ...SCORE_LENGTH_SENSITIVITY, ...(input.lengthSensitivity ?? {}) };
  const observations = input.observations.map((o) => ({ ...o }));
  const byDim = new Map<ScoreDimension, ScoreObservation[]>();
  for (const o of observations) {
    const list = byDim.get(o.dimension) ?? [];
    list.push(o);
    byDim.set(o.dimension, list);
  }
  const scores: NormalisedScore[] = [];
  const byDimension: ScoreNormalisationResult["byDimension"] = {};
  for (const dim of [...byDim.keys()].sort()) {
    const list = byDim.get(dim)!;
    const globalMean = mean(list.map((o) => o.raw));
    const sourceMeans = new Map<string, number[]>();
    const topicMeans = new Map<string, number[]>();
    for (const o of list) {
      if (o.sourceId) sourceMeans.set(o.sourceId, [...(sourceMeans.get(o.sourceId) ?? []), o.raw]);
      if (o.topic) topicMeans.set(o.topic, [...(topicMeans.get(o.topic) ?? []), o.raw]);
    }
    const sourceAdj = new Map<string, number>();
    for (const [k, vals] of sourceMeans) sourceAdj.set(k, clamp(globalMean - mean(vals), -maxAdj, maxAdj));
    const topicAdj = new Map<string, number>();
    for (const [k, vals] of topicMeans) topicAdj.set(k, clamp(globalMean - mean(vals), -maxAdj, maxAdj));
    const dimScores: NormalisedScore[] = list.map((o) => {
      const source = o.sourceId ? round2(sourceAdj.get(o.sourceId) ?? 0) : 0;
      const topic = o.topic ? round2(topicAdj.get(o.topic) ?? 0) : 0;
      const length = round2(-sensitivity[dim] * (o.headlineLength - referenceLength));
      const total = round2(source + topic + length);
      const normalised = round2(clamp(o.raw + total, 0, 100));
      return {
        id: o.id,
        dimension: dim,
        raw: round2(o.raw),
        normalised,
        adjustments: { source, topic, length, total },
        sourceId: o.sourceId ?? null,
        topic: o.topic ?? null,
        headlineLength: o.headlineLength,
        rank: 0,
        provenance: { version: SCORE_SCALE_VERSION, referenceLength, lengthSensitivity: sensitivity[dim] },
      };
    });
    dimScores.sort((a, b) => b.normalised - a.normalised || a.id.localeCompare(b.id));
    dimScores.forEach((s, i) => { s.rank = i + 1; });
    scores.push(...dimScores);
    byDimension[dim] = {
      count: dimScores.length,
      meanRaw: round2(mean(dimScores.map((s) => s.raw))),
      meanNormalised: round2(mean(dimScores.map((s) => s.normalised))),
      rankedIds: dimScores.map((s) => s.id),
    };
  }
  return {
    version: SCORE_SCALE_VERSION,
    generatedAt: now.toISOString(),
    contract: SCORE_SCALE_CONTRACT,
    scores: scores.sort((a, b) => a.dimension.localeCompare(b.dimension) || a.rank - b.rank || a.id.localeCompare(b.id)),
    byDimension,
    provenance: { version: SCORE_SCALE_VERSION, rule: "group-mean-centering (source/topic, clamped) + linear length adjustment; no blended score", inputCount: observations.length, referenceLength },
    notes: [
      "Worked example: a 60-char memeability headline at raw 70 with reference 30 and sensitivity 0.2 gets length adjustment -6 -> 64 (plus source/topic centering if groups exist).",
      "Scores from different sources/topics become comparable on 0..100; raw values are retained alongside adjustments.",
    ],
  };
}

// ---------------- Score versioning & backfill policy (PRJ-5732) ----------------

export const ScoreVersionManifestSchema = z.object({
  version: z.string().min(1).max(120),
  rubricVersion: z.string().min(1).max(80),
  modelVersion: z.string().min(1).max(80),
  presetVersion: z.string().min(1).max(80),
  schemaVersion: z.string().min(1).max(80).default("scores-v1"),
  createdAt: z.string().datetime(),
  effectiveFrom: z.string().datetime().nullable().optional(),
  checksum: z.string().regex(/^[a-z0-9]{16}$/),
});
export type ScoreVersionManifest = z.infer<typeof ScoreVersionManifestSchema>;

function hash16(s: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

export function buildScoreVersionManifest(input: {
  rubricVersion: string;
  modelVersion: string;
  presetVersion: string;
  schemaVersion?: string;
  createdAt?: string;
  effectiveFrom?: string | null;
}): ScoreVersionManifest {
  const schemaVersion = input.schemaVersion ?? "scores-v1";
  const createdAt = input.createdAt && Number.isFinite(Date.parse(input.createdAt)) ? new Date(input.createdAt).toISOString() : new Date().toISOString();
  const effectiveFrom = input.effectiveFrom && Number.isFinite(Date.parse(input.effectiveFrom)) ? new Date(input.effectiveFrom).toISOString() : null;
  const material = `${input.rubricVersion}|${input.modelVersion}|${input.presetVersion}|${schemaVersion}`;
  const checksum = hash16(material);
  return {
    version: `score-ver-${hash16(`${material}|${createdAt.slice(0, 10)}`).slice(0, 8)}`,
    rubricVersion: input.rubricVersion,
    modelVersion: input.modelVersion,
    presetVersion: input.presetVersion,
    schemaVersion,
    createdAt,
    effectiveFrom,
    checksum,
  };
}

export function validateScoreVersionManifest(raw: unknown): { ok: true; value: ScoreVersionManifest } | { ok: false; errors: string[] } {
  const parsed = ScoreVersionManifestSchema.safeParse(raw);
  if (parsed.success) return { ok: true, value: parsed.data };
  return { ok: false, errors: parsed.error.issues.map((i) => `${i.path.join(".") || "manifest"}: ${i.message}`) };
}

export interface StoredScoreVersionRef {
  id: string;
  rubricVersion: string;
  modelVersion: string;
  presetVersion: string;
  scoredAt?: string;
}

export type ScoreChangeComponent = "rubricVersion" | "modelVersion" | "presetVersion";

export interface ScoreBackfillPlan {
  version: string;
  generatedAt: string;
  from: ScoreVersionManifest;
  to: ScoreVersionManifest;
  changeType: "none" | "rubric" | "model" | "preset" | "mixed";
  changedComponents: ScoreChangeComponent[];
  needsBackfill: boolean;
  totalStored: number;
  affectedCount: number;
  affected: { id: string; outdatedComponents: ScoreChangeComponent[] }[];
  batches: { batchId: string; index: number; ids: string[] }[];
  estimate: { items: number; estimatedCostUsd: 0; method: string };
  policy: { mode: "versioned-append"; keepPrevious: true; rollbackVersion: string; chunkSize: number; paidCostUsd: 0; failureFallback: "previous headline-only ranking" };
  idempotencyKey: string;
  provenance: { version: string; rule: string; inputs: { fromVersion: string; toVersion: string; storedCount: number } };
  notes: string[];
}

/** Plan deterministic backfill when rubric/model/preset changes; preserves previous version for rollback. */
export function planScoreBackfill(input: {
  stored: StoredScoreVersionRef[];
  from: ScoreVersionManifest;
  to: ScoreVersionManifest;
  batchSize?: number;
  now?: Date;
}): ScoreBackfillPlan {
  const now = input.now ?? new Date();
  const batchSize = Math.max(1, Math.min(500, Math.floor(Number(input.batchSize ?? 50) || 50)));
  const changed: ScoreChangeComponent[] = [];
  if (input.from.rubricVersion !== input.to.rubricVersion) changed.push("rubricVersion");
  if (input.from.modelVersion !== input.to.modelVersion) changed.push("modelVersion");
  if (input.from.presetVersion !== input.to.presetVersion) changed.push("presetVersion");
  const changeType: ScoreBackfillPlan["changeType"] = changed.length === 0 ? "none" : changed.length > 1 ? "mixed" : (changed[0] === "rubricVersion" ? "rubric" : changed[0] === "modelVersion" ? "model" : "preset");
  const affected: ScoreBackfillPlan["affected"] = [];
  for (const rec of input.stored.slice().sort((a, b) => a.id.localeCompare(b.id))) {
    const outdated: ScoreChangeComponent[] = [];
    for (const c of changed) if (rec[c] !== input.to[c]) outdated.push(c);
    if (outdated.length > 0) affected.push({ id: rec.id, outdatedComponents: outdated });
  }
  const batches: ScoreBackfillPlan["batches"] = [];
  for (let i = 0; i < affected.length; i += batchSize) {
    const ids = affected.slice(i, i + batchSize).map((a) => a.id);
    batches.push({ batchId: `sb_${hash16(`${input.to.version}|${i}|${ids.join(",")}`).slice(0, 12)}`, index: batches.length, ids });
  }
  const needsBackfill = changed.length > 0 && affected.length > 0;
  return {
    version: SCORE_VERSIONING_VERSION,
    generatedAt: now.toISOString(),
    from: input.from,
    to: input.to,
    changeType,
    changedComponents: changed,
    needsBackfill,
    totalStored: input.stored.length,
    affectedCount: affected.length,
    affected,
    batches,
    estimate: { items: affected.length, estimatedCostUsd: 0, method: "deterministic-core recompute; $0 paid AI" },
    policy: { mode: "versioned-append", keepPrevious: true, rollbackVersion: input.from.version, chunkSize: batchSize, paidCostUsd: 0, failureFallback: "previous headline-only ranking" },
    idempotencyKey: `score-backfill:${input.from.version}->${input.to.version}:${hash16(affected.map((a) => a.id).join(",")).slice(0, 12)}`,
    provenance: { version: SCORE_VERSIONING_VERSION, rule: "compare rubric/model/preset components; affect only mismatched stored scores; chunked deterministic batches; previous version retained", inputs: { fromVersion: input.from.version, toVersion: input.to.version, storedCount: input.stored.length } },
    notes: [
      "Rubric/model/preset changes create a new manifest and append new scores; previous versions stay available for comparison/rollback.",
      "Only mismatched stored scores are backfilled, in deterministic batches; re-running with the same plan is idempotent.",
      "Manifest timestamp-only changes require no backfill; malformed manifests fail schema validation.",
    ],
  };
}
