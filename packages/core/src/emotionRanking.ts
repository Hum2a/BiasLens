/**
 * Emotion multi-label features for transparent memeability contributions, valence/arousal
 * ranking features, emotion calibration F1 and sentiment calibration audit by slice
 * (PRJ-5681, PRJ-5683, PRJ-5685). Deterministic/offline; no paid model calls.
 */
import { computeEmotions, EMOTIONS, type EmotionName, type EmotionProfile } from "./emotions";
import { scoreSentiment, SENTIMENT_VERSION } from "./sentiment";

export const EMOTION_FEATURES_VERSION = "emotion-features-v1";
export const VALENCE_AROUSAL_VERSION = "valence-arousal-v1";
export const SENTIMENT_AUDIT_VERSION = "sentiment-calibration-audit-v1";
export const EMOTION_LABEL_THRESHOLD = 20;
export const EMOTION_MIN_F1 = 0.7;

/** Documented default weights for multi-label emotion contribution to memeability (configurable). */
export const EMOTION_MEMEABILITY_WEIGHTS: Record<EmotionName, number> = {
  outrage: 0.12,
  fear: 0.1,
  joy: 0.1,
  disgust: 0.06,
  awe: 0.14,
  schadenfreude: 0.08,
};

export const VALENCE_AROUSAL_RANKING_WEIGHTS = { valence: 0.05, arousal: 0.05 };

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}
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

export interface EmotionContribution {
  emotion: EmotionName;
  score: number; // normalized 0..1
  weight: number;
  contribution: number; // weight * score
}

export interface EmotionRankingFeatures {
  version: string;
  dominant: EmotionName | null;
  multiLabel: EmotionName[];
  scores: Record<EmotionName, number>;
  contributions: EmotionContribution[];
  totalContribution: number;
  drivers: { emotion: EmotionName; contribution: number; score: number }[];
  weights: Record<EmotionName, number>;
  confidence: number;
  provenance: { version: string; model: string; modelVersion: string; ruleVersion: string; inputHash: string; timestamp: string };
  profile: EmotionProfile;
}

export function computeEmotionRankingFeatures(title: string, excerpt?: string | null, opts: { now?: Date; weights?: Partial<Record<EmotionName, number>> } = {}): EmotionRankingFeatures {
  const now = opts.now ?? new Date();
  const weights: Record<EmotionName, number> = { ...EMOTION_MEMEABILITY_WEIGHTS, ...(opts.weights ?? {}) };
  const profile = computeEmotions(title, excerpt);
  const scores = Object.fromEntries(EMOTIONS.map((e) => [e, round4(profile.scores[e] / 100)])) as Record<EmotionName, number>;
  const contributions: EmotionContribution[] = EMOTIONS.map((e) => ({ emotion: e, score: scores[e], weight: weights[e], contribution: round4(scores[e] * weights[e]) })).sort((a, b) => b.contribution - a.contribution || EMOTIONS.indexOf(a.emotion) - EMOTIONS.indexOf(b.emotion));
  const drivers = contributions.filter((c) => c.contribution > 0).slice(0, 3).map((c) => ({ emotion: c.emotion, contribution: c.contribution, score: c.score }));
  const multiLabel = EMOTIONS.filter((e) => profile.scores[e] >= EMOTION_LABEL_THRESHOLD);
  return {
    version: EMOTION_FEATURES_VERSION,
    dominant: profile.dominant,
    multiLabel,
    scores,
    contributions,
    totalContribution: round4(contributions.reduce((s, c) => s + c.contribution, 0)),
    drivers,
    weights,
    confidence: profile.confidence,
    provenance: { version: EMOTION_FEATURES_VERSION, model: "emotions-lexicon", modelVersion: profile.rubricVersion, ruleVersion: "dominant-multilabel-emotion-anchors", inputHash: hash16(`${title}|${excerpt ?? ""}`), timestamp: now.toISOString() },
    profile,
  };
}

export interface ValenceArousalFeatures {
  version: string;
  valence: number; // -1..1 (negative..positive)
  arousal: number; // 0..1 (calm..high activation)
  label: "positive" | "neutral" | "negative";
  intensity: number; // 0..1
  maxEmotion: { emotion: EmotionName | null; score: number };
  ranking: { valenceWeight: number; arousalWeight: number; valenceContribution: number; arousalContribution: number; weightsVersion: string };
  confidence: number;
  provenance: { version: string; rule: string; modelVersion: string; inputHash: string; timestamp: string };
  notes: string[];
}

export const VALENCE_AROUSAL_NOTES = [
  "Valence is derived from the deterministic lexicon sentiment score (-100..100) scaled to -1..1.",
  "Arousal combines emotional intensity (dominant emotion score) and sentiment intensity.",
  "Weights are config-only and any change should be logged via changeRankingWeights.",
];

export function computeValenceArousal(title: string, excerpt?: string | null, opts: { now?: Date; env?: Record<string, string | undefined>; weights?: { valence?: number; arousal?: number } } = {}): ValenceArousalFeatures {
  const now = opts.now ?? new Date();
  const weights = resolveValenceArousalWeights(opts.env ?? {}, opts.weights);
  const text = `${title ?? ""} ${excerpt ?? ""}`.trim();
  const sentiment = scoreSentiment(text);
  const emotions = computeEmotions(title, excerpt);
  const maxScore = Math.max(0, ...EMOTIONS.map((e) => emotions.scores[e]));
  const maxEmotionName = [...EMOTIONS].sort((a, b) => emotions.scores[b] - emotions.scores[a] || EMOTIONS.indexOf(a) - EMOTIONS.indexOf(b))[0];
  const valence = round4(clamp(sentiment.score / 100, -1, 1));
  const arousal = round4(clamp(0.6 * (maxScore / 100) + 0.4 * clamp(sentiment.intensity / 100, 0, 1), 0, 1));
  const intensity = round4(clamp(sentiment.intensity / 100, 0, 1));
  const label = sentiment.label;
  const confidence = round4(clamp(0.5 + 0.25 * (sentiment.hits > 0 ? 1 : 0) + 0.2 * (maxScore > 0 ? 1 : 0), 0, 0.95));
  return {
    version: VALENCE_AROUSAL_VERSION,
    valence,
    arousal,
    label,
    intensity,
    maxEmotion: { emotion: maxScore > 0 ? maxEmotionName : null, score: round4(maxScore / 100) },
    ranking: {
      valenceWeight: weights.weights.valence,
      arousalWeight: weights.weights.arousal,
      valenceContribution: round4(valence * weights.weights.valence),
      arousalContribution: round4(arousal * weights.weights.arousal),
      weightsVersion: weights.version,
    },
    confidence,
    provenance: { version: VALENCE_AROUSAL_VERSION, rule: "sentiment-valence + dominant-emotion/intensity-arousal", modelVersion: SENTIMENT_VERSION, inputHash: hash16(text), timestamp: now.toISOString() },
    notes: VALENCE_AROUSAL_NOTES,
  };
}

export interface ValenceArousalWeights {
  version: string;
  weights: { valence: number; arousal: number };
  source: "default" | "env" | "override";
  configOnly: true;
  notes: string[];
}

export function resolveValenceArousalWeights(env: Record<string, string | undefined> = {}, override: { valence?: number; arousal?: number } = {}): ValenceArousalWeights {
  const read = (key: string, fallback: number) => {
    const raw = env[key];
    if (raw === undefined || raw === "") return null;
    const n = Number(raw);
    return Number.isFinite(n) ? clamp(n, 0, 0.3) : null;
  };
  const envV = read("RANKING_VALENCE_WEIGHT", VALENCE_AROUSAL_RANKING_WEIGHTS.valence);
  const envA = read("RANKING_AROUSAL_WEIGHT", VALENCE_AROUSAL_RANKING_WEIGHTS.arousal);
  const ovV = typeof override.valence === "number" && Number.isFinite(override.valence) ? clamp(override.valence, 0, 0.3) : null;
  const ovA = typeof override.arousal === "number" && Number.isFinite(override.arousal) ? clamp(override.arousal, 0, 0.3) : null;
  const weights = { valence: ovV ?? envV ?? VALENCE_AROUSAL_RANKING_WEIGHTS.valence, arousal: ovA ?? envA ?? VALENCE_AROUSAL_RANKING_WEIGHTS.arousal };
  const source: ValenceArousalWeights["source"] = ovV !== null || ovA !== null ? "override" : envV !== null || envA !== null ? "env" : "default";
  return { version: `${VALENCE_AROUSAL_VERSION}:${hash16(JSON.stringify(weights)).slice(0, 8)}`, weights, source, configOnly: true, notes: ["Valence/arousal weights are configuration-only; changes must be logged with an actor and reason."] };
}

export interface WeightChangeLogEntry {
  at: string;
  actor: string;
  reason: string;
  from: { valence: number; arousal: number };
  to: { valence: number; arousal: number };
  version: string;
}

/** Append an auditable, config-only ranking weight change entry. */
export function changeRankingWeights(log: WeightChangeLogEntry[], input: { actor: string; reason: string; valence?: number; arousal?: number; now?: Date }): { log: WeightChangeLogEntry[]; weights: { valence: number; arousal: number }; version: string; entry: WeightChangeLogEntry } {
  const current = log.length ? log[log.length - 1].to : { valence: VALENCE_AROUSAL_RANKING_WEIGHTS.valence, arousal: VALENCE_AROUSAL_RANKING_WEIGHTS.arousal };
  const nextVal = { valence: clamp(input.valence ?? current.valence, 0, 0.3), arousal: clamp(input.arousal ?? current.arousal, 0, 0.3) };
  const version = `${VALENCE_AROUSAL_VERSION}:${hash16(JSON.stringify(nextVal)).slice(0, 8)}`;
  const entry: WeightChangeLogEntry = { at: (input.now ?? new Date()).toISOString(), actor: input.actor.trim() || "unknown", reason: input.reason.trim() || "unspecified", from: current, to: nextVal, version };
  return { log: [...log, entry], weights: nextVal, version, entry };
}

// ---------------- Emotion calibration F1 (PRJ-5681) ----------------

export interface EmotionCalibrationSample {
  id: string;
  label: EmotionName | "neutral";
  title: string;
  excerpt?: string | null;
}

export interface EmotionCalibrationReport {
  version: string;
  generatedAt: string;
  total: number;
  threshold: number;
  minF1: number;
  exactMatchAccuracy: number;
  perEmotion: Record<string, { support: number; predicted: number; truePositive: number; falsePositive: number; falseNegative: number; precision: number; recall: number; f1: number; floor: number; passed: boolean }>;
  failures: { emotion: string; f1: number; floor: number }[];
  gate: { passed: boolean; minF1: number };
  provenance: { version: string; rule: string; fixture: string; modelVersion: string };
  notes: string[];
}

export function evaluateEmotionCalibration(input: { samples: EmotionCalibrationSample[]; minF1?: number; threshold?: number; now?: Date; fixture?: string }): EmotionCalibrationReport {
  const now = input.now ?? new Date();
  const minF1 = typeof input.minF1 === "number" && Number.isFinite(input.minF1) ? clamp(input.minF1, 0, 1) : EMOTION_MIN_F1;
  const threshold = typeof input.threshold === "number" && Number.isFinite(input.threshold) ? clamp(input.threshold, 1, 100) : EMOTION_LABEL_THRESHOLD;
  const stats = Object.fromEntries(EMOTIONS.map((e) => [e, { support: 0, predicted: 0, tp: 0, fp: 0, fn: 0 }])) as Record<EmotionName, { support: number; predicted: number; tp: number; fp: number; fn: number }>;
  let exact = 0;
  for (const s of input.samples) {
    const profile = computeEmotions(s.title, s.excerpt);
    const predicted = new Set(EMOTIONS.filter((e) => profile.scores[e] >= threshold));
    const expected = new Set<EmotionName>(s.label === "neutral" ? [] : [s.label]);
    if (predicted.size === expected.size && [...expected].every((e) => predicted.has(e))) exact++;
    for (const e of EMOTIONS) {
      const exp = expected.has(e);
      const pred = predicted.has(e);
      if (exp) stats[e].support++;
      if (pred) stats[e].predicted++;
      if (exp && pred) stats[e].tp++;
      else if (!exp && pred) stats[e].fp++;
      else if (exp && !pred) stats[e].fn++;
    }
  }
  const perEmotion: EmotionCalibrationReport["perEmotion"] = {};
  const failures: EmotionCalibrationReport["failures"] = [];
  for (const e of EMOTIONS) {
    const st = stats[e];
    const precision = st.tp + st.fp > 0 ? round4(st.tp / (st.tp + st.fp)) : 0;
    const recall = st.tp + st.fn > 0 ? round4(st.tp / (st.tp + st.fn)) : 0;
    const f1 = precision + recall > 0 ? round4((2 * precision * recall) / (precision + recall)) : 0;
    const passed = f1 >= minF1;
    perEmotion[e] = { support: st.support, predicted: st.predicted, truePositive: st.tp, falsePositive: st.fp, falseNegative: st.fn, precision, recall, f1, floor: minF1, passed };
    if (!passed) failures.push({ emotion: e, f1, floor: minF1 });
  }
  return {
    version: EMOTION_FEATURES_VERSION,
    generatedAt: now.toISOString(),
    total: input.samples.length,
    threshold,
    minF1,
    exactMatchAccuracy: input.samples.length ? round4(exact / input.samples.length) : 0,
    perEmotion,
    failures,
    gate: { passed: failures.length === 0 && input.samples.length > 0, minF1 },
    provenance: { version: EMOTION_FEATURES_VERSION, rule: "multi-label emotions with score>=threshold vs single/neutral label; per-emotion precision/recall/F1 floors", fixture: input.fixture ?? "emotion-calibration.json", modelVersion: "emotions-v1" },
    notes: ["Per-emotion F1 must meet agreed floors before rollout; contributors are shown per headline feature output."],
  };
}

// ---------------- Sentiment calibration audit by slice (PRJ-5685) ----------------

export interface SentimentAuditCase {
  id: string;
  title: string;
  excerpt?: string | null;
  expected: "positive" | "neutral" | "negative";
  sourceId: string;
  topic: string;
  language: string;
}

export interface SentimentSliceAudit {
  key: string;
  total: number;
  errors: number;
  errorRate: number;
  ceiling: number;
  breaching: boolean;
  caveat: string | null;
}

export interface SentimentCalibrationAudit {
  version: string;
  generatedAt: string;
  ceiling: number;
  minSample: number;
  overall: { total: number; errors: number; accuracy: number; errorRate: number };
  bySource: SentimentSliceAudit[];
  byTopic: SentimentSliceAudit[];
  byLanguage: SentimentSliceAudit[];
  knownSkews: { dimension: string; key: string; errorRate: number; ceiling: number; caveat: string }[];
  caveats: string[];
  rolloutBlocked: boolean;
  provenance: { version: string; rule: string; modelVersion: string; evaluatedAt: string };
  notes: string[];
}

export function auditSentimentCalibration(input: { cases: SentimentAuditCase[]; ceiling?: number; minSample?: number; now?: Date }): SentimentCalibrationAudit {
  const now = input.now ?? new Date();
  const ceiling = typeof input.ceiling === "number" && Number.isFinite(input.ceiling) ? clamp(input.ceiling, 0, 1) : 0.25;
  const minSample = typeof input.minSample === "number" && Number.isFinite(input.minSample) ? Math.max(1, Math.floor(input.minSample)) : 2;
  const evaluated = input.cases.map((c) => {
    const pred = scoreSentiment(`${c.title} ${c.excerpt ?? ""}`).label;
    return { ...c, predicted: pred, error: pred !== c.expected };
  });
  const errors = evaluated.filter((e) => e.error).length;
  const slice = (keyOf: (c: SentimentAuditCase) => string): SentimentSliceAudit[] => {
    const map = new Map<string, { total: number; errors: number }>();
    for (const c of evaluated) {
      const k = keyOf(c) || "unknown";
      const cur = map.get(k) ?? { total: 0, errors: 0 };
      cur.total++;
      if (c.error) cur.errors++;
      map.set(k, cur);
    }
    return [...map.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([key, v]) => {
        const errorRate = round4(v.errors / v.total);
        const breaching = v.total >= minSample && errorRate > ceiling;
        const small = v.total < minSample;
        return {
          key,
          total: v.total,
          errors: v.errors,
          errorRate,
          ceiling,
          breaching,
          caveat: breaching ? `Slice ${key} error rate ${errorRate} exceeds ceiling ${ceiling}; recalibrate or publish caveat` : small ? `Slice ${key} has small sample (${v.total} < ${minSample}); results provisional` : null,
        };
      });
  };
  const bySource = slice((c) => c.sourceId);
  const byTopic = slice((c) => c.topic);
  const byLanguage = slice((c) => c.language);
  const knownSkews: SentimentCalibrationAudit["knownSkews"] = [];
  for (const [dimension, rows] of [["source", bySource], ["topic", byTopic], ["language", byLanguage]] as const) {
    for (const r of rows) if (r.breaching) knownSkews.push({ dimension, key: r.key, errorRate: r.errorRate, ceiling, caveat: `Known skew in ${dimension}:${r.key} (error ${r.errorRate} > ${ceiling}); block rollout or publish caveat.` });
  }
  const caveats = [
    ...knownSkews.map((k) => k.caveat),
    ...[...bySource, ...byTopic, ...byLanguage].filter((r) => r.caveat && !r.breaching).map((r) => r.caveat!),
  ];
  const rolloutBlocked = knownSkews.length > 0;
  return {
    version: SENTIMENT_AUDIT_VERSION,
    generatedAt: now.toISOString(),
    ceiling,
    minSample,
    overall: { total: evaluated.length, errors, accuracy: evaluated.length ? round4((evaluated.length - errors) / evaluated.length) : 0, errorRate: evaluated.length ? round4(errors / evaluated.length) : 0 },
    bySource,
    byTopic,
    byLanguage,
    knownSkews,
    caveats: [...new Set(caveats)],
    rolloutBlocked,
    provenance: { version: SENTIMENT_AUDIT_VERSION, rule: "slice error rate vs ceiling; breaching slices block rollout or carry published caveat; small samples marked provisional", modelVersion: SENTIMENT_VERSION, evaluatedAt: now.toISOString() },
    notes: ["Audit report is per release; documented known skews are carried forward until recalibrated.", "Old keyword-bias and VADER fields remain available for comparison."],
  };
}
