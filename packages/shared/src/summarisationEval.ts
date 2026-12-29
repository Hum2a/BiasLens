/**
 * Summarisation evaluation: human + automatic faithfulness, neutrality, coverage, readability,
 * prompt/model rollout gates and cost/latency per summary (PRJ-5650). Offline, deterministic, $0.
 */
import { extractEntities } from "./timelineUpdates";

export const SUMMARISATION_EVAL_VERSION = "summary-eval-v1";
export const SUMMARY_EVAL_DEFAULT_THRESHOLDS = { faithfulness: 0.95, neutrality: 0.9, coverage: 0.8, readability: 0.75 };
export const SUMMARY_EVAL_DEFAULT_MAX_REGRESSION = 0.02;
export const SUMMARY_EVAL_MIN_COVERAGE_TERMS = 0.5;

const LOADED_WORDS = new Set(["shocking", "outrage", "outrageous", "slams", "slammed", "blast", "blasts", "fury", "furious", "disaster", "catastrophic", "chaos", "unbelievable", "insane", "destroyed", "humiliated", "scandal", "disgrace", "betrayal", "bombshell", "meltdown"]);
const STOPWORDS = new Set(["the", "and", "for", "with", "that", "this", "from", "have", "will", "were", "been", "they", "their", "about", "after", "into", "over", "said", "says", "more", "than", "also", "been", "were", "what", "when", "where", "which", "while", "amid", "under", "over", "between", "against", "during", "before", "again", "just", "very", "could", "would", "should", "into", "onto", "upon", "than", "then", "them", "these", "those", "been", "being", "were", "was", "are", "is", "its", "has", "had", "not", "but", "all", "any", "can", "may", "new", "news"]);

export interface SummaryHumanScores {
  faithfulness: number;
  neutrality: number;
  coverage: number;
  readability: number;
}

export interface SummaryEvalCase {
  id: string;
  clusterId: string;
  sourceHeadline: string;
  sourceExcerpt: string;
  summary: string;
  promptVersion: string;
  modelVersion: string;
  humanScores: SummaryHumanScores;
  costUsd?: number;
  latencyMs?: number;
  inputTokens?: number;
  outputTokens?: number;
  costPer1kInputTokensUsd?: number;
  costPer1kOutputTokensUsd?: number;
}

export interface SummaryAutoChecks {
  faithfulness: number;
  neutrality: number;
  coverage: number;
  readability: number;
  numbersSupported: boolean;
  entitiesSupported: boolean;
  inventedNumbers: string[];
  unsupportedEntities: string[];
  loadedWords: string[];
  missingTerms: string[];
}

export interface SummaryBaseline {
  version: string;
  promptVersion: string;
  modelVersion: string;
  metrics: { faithfulness: number; neutrality: number; coverage: number; readability: number; costPer1kSummariesUsd: number; avgLatencyMs: number };
}

export interface SummaryEvalFailure {
  code: "threshold" | "regression" | "invented_number" | "unsupported_entity" | "missing_dataset";
  metric?: string;
  current: number;
  threshold: number | null;
  baseline: number | null;
  delta: number | null;
  message: string;
}

export interface SummarisationEvalReport {
  version: string;
  generatedAt: string;
  dataset: { version: string; cases: number; promptVersions: string[]; modelVersions: string[] };
  promptVersion: string;
  modelVersion: string;
  thresholds: typeof SUMMARY_EVAL_DEFAULT_THRESHOLDS;
  maxRegression: number;
  metrics: {
    faithfulness: number;
    neutrality: number;
    coverage: number;
    readability: number;
    human: { faithfulness: number; neutrality: number; coverage: number; readability: number };
    automatic: { faithfulness: number; neutrality: number; coverage: number; readability: number };
    cost: { totalUsd: number; costPer1kSummariesUsd: number; avgCostPerSummaryUsd: number; avgLatencyMs: number; p95LatencyMs: number; summaries: number };
  };
  perCase: { id: string; summary: string; human: SummaryHumanScores; automatic: SummaryAutoChecks; combined: SummaryHumanScores; costUsd: number; latencyMs: number }[];
  gate: { passed: boolean; blocked: boolean; failures: SummaryEvalFailure[]; baselineCompared: boolean; baseline: SummaryBaseline | null };
  provenance: { version: string; rule: string; generatedAt: string; datasetVersion: string; promptVersion: string; modelVersion: string };
  notes: string[];
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
function round6(n: number): number {
  return Math.round(n * 1_000_000) / 1_000_000;
}
function clamp01(n: number): number {
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0;
}

function numbersIn(text: string): string[] {
  return (String(text).match(/\b\d[\d.,]*%?\b/g) ?? []).map((n) => n.replace(/[,\s]/g, "").replace(/\.$/, ""));
}

function termsIn(text: string): string[] {
  return [...new Set(String(text).toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length > 3 && !STOPWORDS.has(w)))];
}

/** Deterministic automatic checks against source headline/excerpt (numbers, entities, coverage, neutral wording, sentence length). */
export function runSummaryAutoChecks(c: Pick<SummaryEvalCase, "sourceHeadline" | "sourceExcerpt" | "summary">): SummaryAutoChecks {
  const source = `${c.sourceHeadline} ${c.sourceExcerpt}`;
  const srcNums = new Set(numbersIn(source));
  const sumNums = numbersIn(c.summary);
  const inventedNumbers = [...new Set(sumNums.filter((n) => !srcNums.has(n)))];
  const srcEntities = new Set(extractEntities(source).map((e) => e.toLowerCase()));
  const sumEntities = extractEntities(c.summary).map((e) => e.toLowerCase());
  const unsupportedEntities = [...new Set(sumEntities.filter((e) => !srcEntities.has(e) && !srcEntities.has(e.split(/\s+/)[0]) && !source.toLowerCase().includes(e)))];
  const numbersSupported = inventedNumbers.length === 0;
  const entitiesSupported = unsupportedEntities.length === 0;
  const faithfulness = clamp01((numbersSupported ? 0.6 : 0) + (entitiesSupported ? 0.4 : 0) - (inventedNumbers.length + unsupportedEntities.length) * 0.1);
  const summaryLower = c.summary.toLowerCase().replace(/[^a-z\s]/g, " ").split(/\s+/);
  const loadedWords = [...new Set(summaryLower.filter((w) => LOADED_WORDS.has(w)))];
  const neutrality = clamp01(1 - loadedWords.length * 0.25);
  const sourceTerms = termsIn(source);
  const summaryTerms = new Set(termsIn(c.summary));
  const missingTerms = sourceTerms.filter((t) => !summaryTerms.has(t));
  const coverage = sourceTerms.length ? clamp01((sourceTerms.length - missingTerms.length) / sourceTerms.length) : 1;
  const sentences = c.summary.split(/[.!?]+/).map((s) => s.trim()).filter(Boolean);
  const words = c.summary.trim().split(/\s+/).filter(Boolean);
  const avgSentenceWords = sentences.length ? words.length / sentences.length : words.length;
  const readability = clamp01(1 - Math.max(0, avgSentenceWords - 20) * 0.04);
  return { faithfulness, neutrality, coverage, readability, numbersSupported, entitiesSupported, inventedNumbers, unsupportedEntities, loadedWords, missingTerms };
}

function avg(vals: number[]): number {
  return vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : 0;
}

function caseCost(c: SummaryEvalCase): number {
  if (typeof c.costUsd === "number" && Number.isFinite(c.costUsd)) return Math.max(0, c.costUsd);
  const inTok = Math.max(0, Number(c.inputTokens ?? 0) || 0);
  const outTok = Math.max(0, Number(c.outputTokens ?? 0) || 0);
  if (inTok || outTok) return round6((inTok / 1000) * Math.max(0, Number(c.costPer1kInputTokensUsd ?? 0) || 0) + (outTok / 1000) * Math.max(0, Number(c.costPer1kOutputTokensUsd ?? 0) || 0));
  // Deterministic v1 uses zero-cost core models; default cost is $0.
  return 0;
}

function p95(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)];
}

/** Evaluate summary set with human+automatic metrics, cost/latency reporting and prompt/model rollout gates. */
export function evaluateSummarisation(input: {
  cases: SummaryEvalCase[];
  baseline?: SummaryBaseline | null;
  promptVersion?: string;
  modelVersion?: string;
  thresholds?: Partial<typeof SUMMARY_EVAL_DEFAULT_THRESHOLDS>;
  maxRegression?: number;
  datasetVersion?: string;
  now?: Date;
}): SummarisationEvalReport {
  const now = input.now ?? new Date();
  const thresholds = { ...SUMMARY_EVAL_DEFAULT_THRESHOLDS, ...(input.thresholds ?? {}) };
  const maxRegression = Number.isFinite(Number(input.maxRegression)) ? Math.max(0, Number(input.maxRegression)) : SUMMARY_EVAL_DEFAULT_MAX_REGRESSION;
  const cases = input.cases.slice();
  const promptVersion = input.promptVersion ?? cases[0]?.promptVersion ?? "summary-template-v1";
  const modelVersion = input.modelVersion ?? cases[0]?.modelVersion ?? "extractive-summary-v1";
  const perCase = cases.map((c) => {
    const automatic = runSummaryAutoChecks(c);
    const human: SummaryHumanScores = {
      faithfulness: clamp01(c.humanScores.faithfulness),
      neutrality: clamp01(c.humanScores.neutrality),
      coverage: clamp01(c.humanScores.coverage),
      readability: clamp01(c.humanScores.readability),
    };
    const combined: SummaryHumanScores = {
      faithfulness: round4(human.faithfulness * 0.6 + automatic.faithfulness * 0.4),
      neutrality: round4(human.neutrality * 0.6 + automatic.neutrality * 0.4),
      coverage: round4(human.coverage * 0.6 + automatic.coverage * 0.4),
      readability: round4(human.readability * 0.6 + automatic.readability * 0.4),
    };
    return { id: c.id, summary: c.summary.slice(0, 400), human, automatic, combined, costUsd: caseCost(c), latencyMs: Math.max(0, Number(c.latencyMs ?? 0) || 0) };
  });
  const humanAgg = {
    faithfulness: round4(avg(perCase.map((c) => c.human.faithfulness))),
    neutrality: round4(avg(perCase.map((c) => c.human.neutrality))),
    coverage: round4(avg(perCase.map((c) => c.human.coverage))),
    readability: round4(avg(perCase.map((c) => c.human.readability))),
  };
  const autoAgg = {
    faithfulness: round4(avg(perCase.map((c) => c.automatic.faithfulness))),
    neutrality: round4(avg(perCase.map((c) => c.automatic.neutrality))),
    coverage: round4(avg(perCase.map((c) => c.automatic.coverage))),
    readability: round4(avg(perCase.map((c) => c.automatic.readability))),
  };
  const metrics = {
    faithfulness: round4(avg(perCase.map((c) => c.combined.faithfulness))),
    neutrality: round4(avg(perCase.map((c) => c.combined.neutrality))),
    coverage: round4(avg(perCase.map((c) => c.combined.coverage))),
    readability: round4(avg(perCase.map((c) => c.combined.readability))),
    human: humanAgg,
    automatic: autoAgg,
  };
  const totalUsd = round6(perCase.reduce((s, c) => s + c.costUsd, 0));
  const n = perCase.length || 1;
  const cost = { totalUsd, costPer1kSummariesUsd: round6((totalUsd / n) * 1000), avgCostPerSummaryUsd: round6(totalUsd / n), avgLatencyMs: Math.round(avg(perCase.map((c) => c.latencyMs)) * 100) / 100, p95LatencyMs: Math.round(p95(perCase.map((c) => c.latencyMs)) * 100) / 100, summaries: perCase.length };
  const failures: SummaryEvalFailure[] = [];
  if (perCase.length === 0) failures.push({ code: "missing_dataset", current: 0, threshold: null, baseline: null, delta: null, message: "No summary cases supplied." });
  for (const metric of ["faithfulness", "neutrality", "coverage", "readability"] as const) {
    if (metrics[metric] < thresholds[metric] - 1e-12) failures.push({ code: "threshold", metric, current: metrics[metric], threshold: thresholds[metric], baseline: null, delta: null, message: `${metric} ${metrics[metric]} below threshold ${thresholds[metric]}` });
  }
  for (const c of cases) {
    const auto = perCase.find((p) => p.id === c.id)!;
    if (!auto.automatic.numbersSupported) failures.push({ code: "invented_number", metric: "faithfulness", current: auto.automatic.faithfulness, threshold: 1, baseline: null, delta: null, message: `Case ${c.id} has unsupported numbers: ${auto.automatic.inventedNumbers.join(", ")}` });
    if (!auto.automatic.entitiesSupported) failures.push({ code: "unsupported_entity", metric: "faithfulness", current: auto.automatic.faithfulness, threshold: 1, baseline: null, delta: null, message: `Case ${c.id} has unsupported entities: ${auto.automatic.unsupportedEntities.join(", ")}` });
  }
  const baseline = input.baseline ?? null;
  if (baseline) {
    for (const metric of ["faithfulness", "neutrality", "coverage", "readability"] as const) {
      const b = baseline.metrics[metric];
      const delta = round4(metrics[metric] - b);
      if (delta < -maxRegression - 1e-12) failures.push({ code: "regression", metric, current: metrics[metric], threshold: null, baseline: b, delta, message: `${metric} regressed ${Math.abs(delta)} vs baseline ${b} (max ${maxRegression})` });
    }
  }
  const gate = { passed: failures.length === 0, blocked: failures.length > 0, failures, baselineCompared: Boolean(baseline), baseline };
  return {
    version: SUMMARISATION_EVAL_VERSION,
    generatedAt: now.toISOString(),
    dataset: { version: input.datasetVersion ?? "summary-eval-dataset-v1", cases: cases.length, promptVersions: [...new Set(cases.map((c) => c.promptVersion))].sort(), modelVersions: [...new Set(cases.map((c) => c.modelVersion))].sort() },
    promptVersion,
    modelVersion,
    thresholds,
    maxRegression,
    metrics: { ...metrics, cost },
    perCase,
    gate,
    provenance: { version: SUMMARISATION_EVAL_VERSION, rule: "combined=0.6*human+0.4*auto; gates per metric + baseline regression + invented numbers/entities; cost per 1k summaries reported", generatedAt: now.toISOString(), datasetVersion: input.datasetVersion ?? "summary-eval-dataset-v1", promptVersion, modelVersion },
    notes: [
      "Prompt/model changes are gated by absolute thresholds and baseline regression deltas; failures block rollout.",
      "Automatic checks are deterministic metadata-only heuristics; human scores remain required for nuanced faithfulness/neutrality.",
      "v1 deterministic summaries report $0 cost; cost fields allow future provider accounting.",
    ],
  };
}
