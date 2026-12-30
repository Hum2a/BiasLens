/**
 * Public methodology & transparency payload: published signals, every label type,
 * model/version history, known limitations, correction/appeal route and accuracy stats
 * sourced directly from committed eval baselines (PRJ-5725).
 */
import evalBaselineJson from "../../../fixtures/evals/eval-baseline.json";
import summaryBaselineJson from "../../../fixtures/evals/summary-eval-baseline.json";
import clusterQualityBaselineJson from "../../../fixtures/evals/cluster-gold-baseline.json";
import { VERDICT_CATEGORIES, VERDICT_TAXONOMY_VERSION } from "./verdictTaxonomy";
import { TOPIC_DEFINITIONS, TOPIC_TAXONOMY_VERSION } from "./taxonomy";
import { CLUSTER_LIFECYCLES } from "./schemas";
import { LEAN_AXES_VERSION } from "./leanRubrics";
import { SATIRE_VERSION } from "./satire";
import { EVAL_HARNESS_VERSION } from "./evalHarness";
import { GOLD_DATASET_VERSION } from "./feedbackDataset";
import { MODEL_REGISTRY_VERSION } from "./modelRegistry";
import { SUMMARISATION_EVAL_VERSION } from "./summarisationEval";
import { RUMOUR_LIFECYCLE_VERSION, RUMOUR_STATES, FRINGE_POLICY_VERSION } from "./misinformationPolicy";
import { PREDICTION_TRACKING_VERSION } from "./predictionTracking";
import { QUOTE_VERIFICATION_VERSION } from "./quoteVerification";
import { CORRECTION_PROPAGATION_VERSION } from "./misinformationPolicy";

export const METHODOLOGY_VERSION = "methodology-transparency-v1";

const evalBaseline = evalBaselineJson as { version: string; generatedAt: string; productionVersions?: Record<string, string>; tasks: { taskId: string; metric: string; value: number }[] };
const summaryBaseline = summaryBaselineJson as { version: string; promptVersion: string; modelVersion: string; metrics: Record<string, number> };
const clusterBaseline = clusterQualityBaselineJson as { version: string; pairwiseF1: number; bcubedF1: number };

export const PUBLISHED_LABEL_TYPES: { id: string; label: string; values?: string[]; description: string; sourceVersion: string }[] = [
  { id: "bias_estimate", label: "Bias estimate", description: "Explainable estimate (-100..100) from text signals, never a verdict or outlet truth claim.", sourceVersion: "scores-v1" },
  { id: "bias_band", label: "Bias band", values: ["left", "centre", "right"], description: "Coarse band derived from the estimate score thresholds (left <= -15, right >= 15).", sourceVersion: "scores-v1" },
  { id: "verdict", label: "Verification verdict", values: [...VERDICT_CATEGORIES], description: "Claim verification state with criteria, required evidence and re-review dates.", sourceVersion: VERDICT_TAXONOMY_VERSION },
  { id: "topic", label: "Topic", values: Object.keys(TOPIC_DEFINITIONS), description: "Multi-label editorial topics/subtopics.", sourceVersion: TOPIC_TAXONOMY_VERSION },
  { id: "sentiment", label: "Sentiment label", values: ["positive", "neutral", "negative"], description: "Lexicon sentiment + divergence caveat between headline and excerpt.", sourceVersion: "sentiment-divergence-v2" },
  { id: "emotion", label: "Emotion", values: ["outrage", "fear", "joy", "disgust", "awe", "schadenfreude"], description: "Multi-label emotion contributors with explicit memeability weights.", sourceVersion: "emotion-features-v1" },
  { id: "cluster_lifecycle", label: "Cluster lifecycle", values: [...CLUSTER_LIFECYCLES], description: "Derived cluster status (breaking/developing/settled/archived/takedown/quarantined).", sourceVersion: "status-v1" },
  { id: "satire", label: "Satire classification", values: ["satire", "borderline", "not_satire"], description: "Satire classifier/registry with confidence/cues; satire excluded from factual corroboration.", sourceVersion: SATIRE_VERSION },
  { id: "rumour_state", label: "Rumour lifecycle state", values: [...RUMOUR_STATES], description: "Evidence-gated rumour state machine; debunked requires fact-check/primary evidence.", sourceVersion: RUMOUR_LIFECYCLE_VERSION },
  { id: "fringe_claim", label: "Fringe/conspiracy claim handling", values: ["fringe_claim", "debunking_context"], description: "Fringe claims labelled, deprioritised and always paired with verdict or withheld; debunking exception.", sourceVersion: FRINGE_POLICY_VERSION },
  { id: "prediction", label: "Prediction tracking", values: ["pending", "due", "overdue", "resolved"], description: "Predictive claims with due dates, owners and outcome links.", sourceVersion: PREDICTION_TRACKING_VERSION },
  { id: "quote_verification", label: "Quote verification", values: ["verified", "headline_only_unverified", "excerpt_only_unverified", "unverified_no_body"], description: "Exact body-match verification; headline-only quotes flagged.", sourceVersion: QUOTE_VERIFICATION_VERSION },
  { id: "correction", label: "Correction/retraction", values: ["correction", "retraction"], description: "Publisher correction/retraction detection propagated to downstream artefacts with alerts.", sourceVersion: CORRECTION_PROPAGATION_VERSION },
  { id: "source_reliability", label: "Source reliability tier", values: ["high", "medium", "low", "unrated"], description: "Transparent source reliability tier derived from published criteria, always provisional where noted.", sourceVersion: "source-reliability-v1" },
  { id: "legal_hold", label: "Legal hold", values: ["held_pending_legal_review", "released", "released_with_redaction"], description: "Temporary ranking hold for legal/defamation risk pending senior review.", sourceVersion: "legal-escalation-v1" },
  { id: "meme_risk", label: "Meme safety/risk", values: ["safe", "review", "blocked"], description: "Caption safety and risk tier; high risk excluded/blocked.", sourceVersion: "meme-safety-v1" },
  { id: "translation", label: "Translation context", values: ["original_visible", "translated", "not_translated"], description: "Original text always shown alongside translation with model/prompt/glossary provenance.", sourceVersion: "translation-v1" },
  { id: "headline_style", label: "Headline style/gaming signals", values: ["caps", "question", "loaded_language", "keyword_stuffing", "outrage_bait"], description: "Deterministic style/gaming detection signals, review prompts not verdicts.", sourceVersion: "gaming-detection-v1" },
];

export const METHODOLOGY_SIGNALS = [
  { id: "bias_axes", label: "Topic lean / framing lean / institutional trust axes", description: "Text-first anchored rubric with separate axes and neutral midpoint; not outlet-reputation guessing.", version: LEAN_AXES_VERSION },
  { id: "verification", label: "Claim verification verdict taxonomy", description: "Supported/disputed/false/unverified/missing_context/corrected/retracted/satire with evidence criteria.", version: VERDICT_TAXONOMY_VERSION },
  { id: "source_reliability", label: "Source reliability criteria", description: "Ownership transparency, corrections practice, fact-check record, original reporting; provisional tiers.", version: "source-reliability-v1" },
  { id: "corroboration", label: "Independent corroboration & syndication collapse", description: "Ownership/syndication graphs collapse wire copies into independent origins.", version: "corroboration-v1" },
  { id: "emotion_sentiment", label: "Sentiment, emotion and valence/arousal features", description: "Lexicon/anchored features with calibration audits and transparent memeability contributions.", version: "sentiment-emotions-v1" },
  { id: "entity_geo", label: "Entity salience, NER and geographic scope", description: "Salience scoring and gazetteer disambiguation; location scope with evidence.", version: "entity-geo-v1" },
  { id: "quotes_misinfo", label: "Quotes, predictions, rumour lifecycle, corrections, fringe policy", description: "Verbatim quote checks, due-date predictions, state machine and correction propagation.", version: RUMOUR_LIFECYCLE_VERSION },
  { id: "ranking", label: "Ranking presets, freshness and memeability", description: "Transparent presets with explanations, risk blocks and diversity guardrails.", version: "presets-v1" },
  { id: "meme_safety", label: "Meme caption safety", description: "Deterministic caption guardrails and no-personal-names rule.", version: "meme-safety-v1" },
  { id: "translation", label: "Translation routing & quality", description: "Headline+summary translation with body on demand, glossary and consistency checks.", version: "translation-v1" },
];

export const METHODOLOGY_KNOWN_LIMITATIONS = [
  "Scores and labels are explainable estimates, not verdicts on truth, intent or outlet bias.",
  "Bias lean anchors are English-first; multilingual calibration remains limited.",
  "Lexicon/heuristic signals can miss sarcasm, context and novel phrasing; human review remains required for high-impact/extreme/legal flags.",
  "Fixtures are synthetic/small; live shadow samples and larger human double-labelled sets are ongoing work.",
  "No full article text, paywall bypass or publisher images are stored; summaries/quotes rely on metadata and transient licensed verification.",
  "Historical scores may be versioned/backfilled; compare scores within the same model/rubric version.",
  "Source reliability tiers and external rater data may be provisional placeholders pending licensed datasets.",
];

export interface MethodologyTransparency {
  version: string;
  generatedAt: string;
  title: string;
  subtitle: string;
  sections: { signals: typeof METHODOLOGY_SIGNALS; labelTypes: typeof PUBLISHED_LABEL_TYPES; modelVersionHistory: { component: string; version: string; notes: string }[]; knownLimitations: string[] };
  correctionAppealRoute: { appealEndpoint: string; statusEndpoint: string; reviewQueueEndpoint: string; reviewQueue: string; slaHours: number; reachesReviewQueue: boolean; verifiedContactRequired: boolean; description: string };
  accuracyStats: { taskId: string; metric: string; value: number; unit: string; reportPath: string; datasetVersion: string }[];
  modelVersionHistory: { component: string; version: string; notes: string }[];
  evalReports: { report: string; version: string; datasetVersion: string }[];
  provenance: { version: string; rule: string; sources: string[]; generatedAt: string };
  notes: string[];
}

export function buildMethodologyTransparency(now: Date = new Date()): MethodologyTransparency {
  const modelVersionHistory = [
    { component: "Scoring rubric / presets", version: evalBaseline.productionVersions?.rubric ?? "scores-v1", notes: "Explainable scoring signals and weights; presets versioned with changelog." },
    { component: "Model registry", version: MODEL_REGISTRY_VERSION, notes: "Deterministic-core zero-cost entries; every output stamps model+prompt provenance." },
    { component: "Lean axes", version: LEAN_AXES_VERSION, notes: "Topic/framing/institutional trust anchors and neutral midpoint." },
    { component: "Verdict taxonomy", version: VERDICT_TAXONOMY_VERSION, notes: "Verification categories with required evidence and re-review cadence." },
    { component: "Topic taxonomy", version: TOPIC_TAXONOMY_VERSION, notes: "Canonical topics/subtopics and thresholds." },
    { component: "Evaluation harness", version: EVAL_HARNESS_VERSION, notes: "Per-task/per-slice thresholds + baseline deltas; no blended score." },
    { component: "Gold dataset", version: GOLD_DATASET_VERSION, notes: "Stratified gold set with inter-rater kappa/agreement." },
    { component: "Summarisation eval", version: SUMMARISATION_EVAL_VERSION, notes: "Human+automatic faithfulness/neutrality/coverage/readability gates." },
    { component: "Cluster quality", version: "cluster-quality-v1", notes: "Pairwise + BCubed evaluation with per-topic/language slices." },
    { component: "Translation / multilingual routing", version: "translation-v1", notes: "Deterministic core glossary + per-language quality gates." },
  ];
  const accuracyStats = [
    ...evalBaseline.tasks.map((t) => ({ taskId: t.taskId, metric: t.metric, value: t.value, unit: t.metric.includes("rate") ? "ratio" : "score", reportPath: "docs/ops/OFFLINE_EVAL_REPORT.md", datasetVersion: evalBaseline.productionVersions?.goldDataset ?? GOLD_DATASET_VERSION })),
    ...["faithfulness", "neutrality", "coverage", "readability"].map((m) => ({ taskId: "summarisation", metric: m, value: summaryBaseline.metrics[m], unit: "score", reportPath: "docs/ops/SUMMARY_EVAL_REPORT.md", datasetVersion: "summary-eval-dataset-v1" })),
    { taskId: "cluster_quality", metric: "pairwiseF1", value: clusterBaseline.pairwiseF1, unit: "score", reportPath: "docs/ops/CLUSTER_QUALITY_REPORT.md", datasetVersion: "cluster-gold-v1" },
    { taskId: "cluster_quality", metric: "bcubedF1", value: clusterBaseline.bcubedF1, unit: "score", reportPath: "docs/ops/CLUSTER_QUALITY_REPORT.md", datasetVersion: "cluster-gold-v1" },
  ];
  return {
    version: METHODOLOGY_VERSION,
    generatedAt: now.toISOString(),
    title: "BiasLens methodology & transparency",
    subtitle: "How signals, labels, ranking and corrections work — updated per release.",
    sections: { signals: METHODOLOGY_SIGNALS, labelTypes: PUBLISHED_LABEL_TYPES, modelVersionHistory, knownLimitations: METHODOLOGY_KNOWN_LIMITATIONS },
    correctionAppealRoute: {
      appealEndpoint: "POST /api/v1/outlet-appeals",
      statusEndpoint: "GET /api/v1/outlet-appeals/:id",
      reviewQueueEndpoint: "GET /api/v1/admin/outlet-appeals",
      reviewQueue: "outlet_appeals",
      slaHours: 120,
      reachesReviewQueue: true,
      verifiedContactRequired: true,
      description: "Outlets submit correction/label appeals with verified publisher-domain contact; appeals enter the admin review queue with 5-working-day SLA and label history.",
    },
    accuracyStats,
    modelVersionHistory,
    evalReports: [
      { report: "docs/ops/OFFLINE_EVAL_REPORT.md", version: EVAL_HARNESS_VERSION, datasetVersion: GOLD_DATASET_VERSION },
      { report: "docs/ops/SUMMARY_EVAL_REPORT.md", version: SUMMARISATION_EVAL_VERSION, datasetVersion: "summary-eval-dataset-v1" },
      { report: "docs/ops/CLUSTER_QUALITY_REPORT.md", version: "cluster-quality-v1", datasetVersion: "cluster-gold-v1" },
    ],
    provenance: { version: METHODOLOGY_VERSION, rule: "accuracy stats imported from committed eval baselines; label types cover every published label family; appeal route points at outlet review queue", sources: ["fixtures/evals/eval-baseline.json", "fixtures/evals/summary-eval-baseline.json", "fixtures/evals/cluster-gold-baseline.json"], generatedAt: now.toISOString() },
    notes: ["Page covers every published label type and cites eval reports; updated per release.", "Appeal route reaches the admin outlet review queue."],
  };
}
