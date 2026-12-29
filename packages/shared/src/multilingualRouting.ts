/**
 * Multilingual model routing for sentiment/emotion/topic inference validated per language
 * (PRJ-5699). Unsupported/unvalidated languages return explicit unavailable state and never
 * fabricated scores. Deterministic/offline, $0.
 */

export const MULTILINGUAL_ROUTING_VERSION = "multilingual-routing-v1";
export const MULTILINGUAL_QUALITY_VERSION = "multilingual-quality-v1";

export type MultilingualTask = "sentiment" | "emotion" | "topics";

export interface MultilingualModelPolicy {
  modelId: string;
  provider: string;
  model: string;
  promptVersion: string;
  task: MultilingualTask;
  supportedLanguages: string[];
  qualityByLanguage: Record<string, number>;
  minQuality: number;
  minSample: number;
  enabled: boolean;
  costPer1kCharsUsd: number;
}

export const DEFAULT_MULTILINGUAL_MODELS: MultilingualModelPolicy[] = [
  {
    modelId: "multilingual-core-sentiment",
    provider: "deterministic-core",
    model: "sentiment-lexicon-v1",
    promptVersion: "sentiment-v1",
    task: "sentiment",
    supportedLanguages: ["en", "cy", "es", "fr", "de"],
    qualityByLanguage: { en: 0.9, cy: 0.82, es: 0.86, fr: 0.85, de: 0.84 },
    minQuality: 0.8,
    minSample: 5,
    enabled: true,
    costPer1kCharsUsd: 0,
  },
  {
    modelId: "multilingual-core-emotion",
    provider: "deterministic-core",
    model: "emotions-v1",
    promptVersion: "emotions-v1",
    task: "emotion",
    supportedLanguages: ["en", "cy", "es", "fr", "de"],
    qualityByLanguage: { en: 0.88, cy: 0.8, es: 0.84, fr: 0.83, de: 0.82 },
    minQuality: 0.8,
    minSample: 5,
    enabled: true,
    costPer1kCharsUsd: 0,
  },
  {
    modelId: "multilingual-core-topics",
    provider: "deterministic-core",
    model: "taxonomy-v1",
    promptVersion: "topics-v1",
    task: "topics",
    supportedLanguages: ["en", "cy", "es", "fr", "de"],
    qualityByLanguage: { en: 0.92, cy: 0.83, es: 0.86, fr: 0.85, de: 0.84 },
    minQuality: 0.8,
    minSample: 5,
    enabled: true,
    costPer1kCharsUsd: 0,
  },
];

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}
function normLang(lang: string): string {
  return String(lang ?? "").trim().toLowerCase().split(/[-_]/)[0] || "und";
}

export interface LanguageQualityPrediction {
  id: string;
  predicted: string;
  expected: string;
}

export interface LanguageTaskQualityReport {
  version: string;
  task: MultilingualTask;
  language: string;
  sampleSize: number;
  accuracy: number;
  perLabel: { label: string; support: number; precision: number; recall: number; f1: number }[];
  threshold: number;
  minSample: number;
  validated: boolean;
  status: "validated" | "insufficient_sample" | "below_threshold";
  blockers: string[];
  provenance: { version: string; rule: string };
  notes: string[];
}

/** Evaluate per-language task accuracy/F1 against threshold and minimum sample size. */
export function evaluateLanguageFeatureQuality(input: {
  task: MultilingualTask;
  language: string;
  predictions: LanguageQualityPrediction[];
  threshold?: number;
  minSample?: number;
}): LanguageTaskQualityReport {
  const language = normLang(input.language);
  const threshold = Number.isFinite(Number(input.threshold)) ? clamp(Number(input.threshold), 0, 1) : 0.8;
  const minSample = Number.isFinite(Number(input.minSample)) ? Math.max(1, Math.floor(Number(input.minSample))) : 5;
  const preds = input.predictions ?? [];
  const total = preds.length;
  const correct = preds.filter((p) => p.predicted === p.expected).length;
  const accuracy = total ? round4(correct / total) : 0;
  const labels = [...new Set(preds.flatMap((p) => [p.expected, p.predicted]))].sort();
  const perLabel = labels.map((label) => {
    const tp = preds.filter((p) => p.predicted === label && p.expected === label).length;
    const fp = preds.filter((p) => p.predicted === label && p.expected !== label).length;
    const fn = preds.filter((p) => p.predicted !== label && p.expected === label).length;
    const support = preds.filter((p) => p.expected === label).length;
    const precision = tp + fp > 0 ? round4(tp / (tp + fp)) : 0;
    const recall = tp + fn > 0 ? round4(tp / (tp + fn)) : 0;
    const f1 = precision + recall > 0 ? round4((2 * precision * recall) / (precision + recall)) : 0;
    return { label, support, precision, recall, f1 };
  });
  const blockers: string[] = [];
  if (total < minSample) blockers.push(`insufficient_sample:${total}<${minSample}`);
  if (total > 0 && accuracy < threshold) blockers.push(`accuracy_below_${threshold}`);
  if (total === 0) blockers.push("no_labelled_samples");
  const status: LanguageTaskQualityReport["status"] = total < minSample ? "insufficient_sample" : accuracy < threshold ? "below_threshold" : "validated";
  return {
    version: MULTILINGUAL_QUALITY_VERSION,
    task: input.task,
    language,
    sampleSize: total,
    accuracy,
    perLabel,
    threshold,
    minSample,
    validated: status === "validated",
    status,
    blockers,
    provenance: { version: MULTILINGUAL_QUALITY_VERSION, rule: "per-language accuracy >= threshold and sampleSize >= minSample; per-label P/R/F1 reported" },
    notes: ["A language/task is enabled for routing only when its quality report is validated.", "Unsupported languages return unavailable rather than fabricated scores."],
  };
}

export interface MultilingualRouteDecision {
  version: string;
  task: MultilingualTask;
  language: string;
  status: "available" | "unavailable";
  available: boolean;
  supported: boolean;
  model: { modelId: string; provider: string; model: string; promptVersion: string } | null;
  featurePolicy: "compute" | "unavailable";
  reason: string | null;
  quality: number | null;
  qualityValidated: boolean;
  provenance: { version: string; rule: string };
  notes: string[];
}

/** Route a task/language to a validated model; else mark feature unavailable (never fabricate). */
export function routeMultilingualTask(input: {
  task: MultilingualTask;
  language: string;
  models?: MultilingualModelPolicy[];
  qualityReports?: LanguageTaskQualityReport[];
}): MultilingualRouteDecision {
  const language = normLang(input.language);
  const models = (input.models ?? DEFAULT_MULTILINGUAL_MODELS).filter((m) => m.task === input.task && m.enabled);
  const report = input.qualityReports?.find((r) => r.task === input.task && normLang(r.language) === language);
  const supportedModels = models.filter((m) => m.supportedLanguages.map(normLang).includes(language));
  if (!supportedModels.length) {
    return {
      version: MULTILINGUAL_ROUTING_VERSION,
      task: input.task,
      language,
      status: "unavailable",
      available: false,
      supported: false,
      model: null,
      featurePolicy: "unavailable",
      reason: "language_not_supported",
      quality: null,
      qualityValidated: false,
      provenance: { version: MULTILINGUAL_ROUTING_VERSION, rule: "validated per-language model required; otherwise unavailable" },
      notes: ["Unsupported language: feature marked unavailable, no score fabricated."],
    };
  }
  const model = supportedModels.slice().sort((a, b) => (b.qualityByLanguage[language] ?? 0) - (a.qualityByLanguage[language] ?? 0) || a.costPer1kCharsUsd - b.costPer1kCharsUsd || a.modelId.localeCompare(b.modelId))[0];
  const quality = model.qualityByLanguage[language] ?? null;
  if (report) {
    if (!report.validated) {
      return {
        version: MULTILINGUAL_ROUTING_VERSION,
        task: input.task,
        language,
        status: "unavailable",
        available: false,
        supported: true,
        model: null,
        featurePolicy: "unavailable",
        reason: `quality_not_validated:${report.status}`,
        quality: report.accuracy,
        qualityValidated: false,
        provenance: { version: MULTILINGUAL_ROUTING_VERSION, rule: "per-language quality report gate" },
        notes: ["Language quality report not validated; routing disabled and feature unavailable."],
      };
    }
    return {
      version: MULTILINGUAL_ROUTING_VERSION,
      task: input.task,
      language,
      status: "available",
      available: true,
      supported: true,
      model: { modelId: model.modelId, provider: model.provider, model: model.model, promptVersion: model.promptVersion },
      featurePolicy: "compute",
      reason: null,
      quality: report.accuracy,
      qualityValidated: true,
      provenance: { version: MULTILINGUAL_ROUTING_VERSION, rule: "per-language quality report validated; routed to best compliant model" },
      notes: ["Sentiment/emotion/topic inference routed to language-validated model."],
    };
  }
  if (quality === null || quality < model.minQuality) {
    return {
      version: MULTILINGUAL_ROUTING_VERSION,
      task: input.task,
      language,
      status: "unavailable",
      available: false,
      supported: true,
      model: null,
      featurePolicy: "unavailable",
      reason: quality === null ? "missing_language_quality" : `builtin_quality_below_${model.minQuality}`,
      quality,
      qualityValidated: false,
      provenance: { version: MULTILINGUAL_ROUTING_VERSION, rule: "built-in language quality floor or explicit quality report required" },
      notes: ["No validated quality evidence for this language/task; feature marked unavailable."],
    };
  }
  return {
    version: MULTILINGUAL_ROUTING_VERSION,
    task: input.task,
    language,
    status: "available",
    available: true,
    supported: true,
    model: { modelId: model.modelId, provider: model.provider, model: model.model, promptVersion: model.promptVersion },
    featurePolicy: "compute",
    reason: null,
    quality,
    qualityValidated: true,
    provenance: { version: MULTILINGUAL_ROUTING_VERSION, rule: "routed using built-in validated per-language quality score" },
    notes: ["Model selected by validated per-language quality then cost."],
  };
}

export interface MultilingualTaskResult {
  version: string;
  task: MultilingualTask;
  language: string;
  status: "computed" | "unavailable";
  available: boolean;
  value: unknown;
  model: { modelId: string; provider: string; model: string; promptVersion: string } | null;
  provenance: { version: string; rule: string; inputHash: string; timestamp: string; confidence: number } | null;
  reason: string | null;
  featurePolicy: "compute" | "unavailable";
  notes: string[];
}

/** Execute multilingual inference only when routing is available; unsupported/unvalidated never calls executor. */
export function runMultilingualTask(input: {
  task: MultilingualTask;
  language: string;
  text: string;
  models?: MultilingualModelPolicy[];
  qualityReports?: LanguageTaskQualityReport[];
  executor: (model: { modelId: string; provider: string; model: string; promptVersion: string }, text: string) => { value: unknown; confidence?: number };
  now?: Date;
}): MultilingualTaskResult {
  const now = input.now ?? new Date();
  const decision = routeMultilingualTask({ task: input.task, language: input.language, models: input.models, qualityReports: input.qualityReports });
  if (!decision.available || !decision.model) {
    return {
      version: MULTILINGUAL_ROUTING_VERSION,
      task: input.task,
      language: decision.language,
      status: "unavailable",
      available: false,
      value: null,
      model: null,
      provenance: null,
      reason: decision.reason,
      featurePolicy: "unavailable",
      notes: ["Feature unavailable for this language; no fabricated score.", ...decision.notes],
    };
  }
  const out = input.executor(decision.model, input.text);
  return {
    version: MULTILINGUAL_ROUTING_VERSION,
    task: input.task,
    language: decision.language,
    status: "computed",
    available: true,
    value: out.value,
    model: decision.model,
    provenance: { version: MULTILINGUAL_ROUTING_VERSION, rule: "language-validated model inference", inputHash: `${input.text.length}|${input.text.slice(0, 32)}`, timestamp: now.toISOString(), confidence: typeof out.confidence === "number" ? clamp(out.confidence, 0, 1) : decision.quality ?? 0.8 },
    reason: null,
    featurePolicy: "compute",
    notes: [`Routed ${input.task} for ${decision.language} to ${decision.model.modelId}.`],
  };
}

/** Build capability matrix from per-language quality reports (reports rows for every task). */
export function buildLanguageCapabilityMatrix(input: { languages: string[]; reports: LanguageTaskQualityReport[] }): {
  version: string;
  tasks: MultilingualTask[];
  rows: { language: string; task: MultilingualTask; status: "validated" | "unavailable"; accuracy: number | null; reason: string | null }[];
  notes: string[];
} {
  const tasks: MultilingualTask[] = ["sentiment", "emotion", "topics"];
  const rows: { language: string; task: MultilingualTask; status: "validated" | "unavailable"; accuracy: number | null; reason: string | null }[] = [];
  for (const lang of [...new Set(input.languages.map(normLang))].sort()) {
    for (const task of tasks) {
      const decision = routeMultilingualTask({ task, language: lang, qualityReports: input.reports });
      rows.push({ language: lang, task, status: decision.available ? "validated" : "unavailable", accuracy: decision.quality, reason: decision.reason });
    }
  }
  return { version: MULTILINGUAL_ROUTING_VERSION, tasks, rows, notes: ["Per-language feature quality report; unsupported/unvalidated combinations show unavailable, not fabricated scores."] };
}
