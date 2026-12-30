/** Ranking quality north-star metrics and experiment template guardrails (PRJ-6207). */
import { z } from "zod";
import { RANK_FACTORS } from "./rankingContract";
import { PRESET_NAMES } from "./schemas";

export const RANKING_QUALITY_VERSION = "ranking-quality-v1";

export const RANKING_NORTH_STAR_METRICS = [
  {
    id: "cluster_comprehension",
    label: "Cluster comprehension",
    definition: "Share of readers who can correctly identify what happened and that the cluster compares how different outlets frame the same story (rolling 7-day survey / comprehension task pass rate).",
    target: ">= 80% pass rate; no decline > 3pp week-over-week",
    source: "Weekly comprehension task (random sample of clusters; minimum 30 responses)",
  },
  {
    id: "source_diversity",
    label: "Source diversity",
    definition: "Effective number of independent owners/outlets represented in the feed and within multi-source clusters (1 - top-owner share, ownership-aware).",
    target: "Top outlet share <= 45%; cluster independent-owner diversity score >= 60",
    source: "Coverage diversity dashboard (`GET /api/v1/diversity`) and cluster perspective diversity",
  },
  {
    id: "correction_rate",
    label: "Correction rate",
    definition: "Share of published clusters/stories that receive a publisher correction or retraction, and median time to correction propagation; lower is better.",
    target: "No increase vs baseline; 100% corrections propagate within 30 minutes",
    source: "Corrections feed and moderation transparency report",
  },
] as const;

export type RankingNorthStarMetricId = (typeof RANKING_NORTH_STAR_METRICS)[number]["id"];

export const RANKING_GUARDRAIL_METRICS = [
  {
    id: "ctr",
    label: "Click-through rate (guardrail only)",
    definition: "Outbound click-through rate on feed/story cards.",
    rule: "Guardrail only — CTR must never be the primary experiment metric or sole optimisation target; an experiment that raises CTR while breaching a diversity or correction guardrail must stop.",
  },
  {
    id: "extreme_lean_exposure",
    label: "Extreme lean exposure",
    definition: "Share of feed impressions with |bias score| >= 60.",
    rule: "Guardrail: must not increase by more than 5pp vs control without a documented fairness review.",
  },
] as const;

export const NORTH_STAR_METRIC_IDS = ["cluster_comprehension", "source_diversity", "correction_rate"] as const;
export const GUARDRAIL_METRIC_IDS = ["ctr", "extreme_lean_exposure"] as const;

export const ExperimentGuardrailSchema = z
  .object({
    sourceDiversity: z
      .object({
        minTopOutletShareGuard: z.number().min(0).max(1),
        maxTopOutletShare: z.number().min(0).max(1),
        action: z.enum(["stop", "review"]),
      })
      .strict(),
    correctionRate: z
      .object({
        maxCorrectionRate: z.number().min(0).max(1),
        maxPropagationMinutes: z.number().int().min(1).max(1440),
        action: z.enum(["stop", "review"]),
      })
      .strict(),
    /** Largest change allowed in what readers see most. A plan may set lower limits, never higher ones (PRJ-6209). */
    fairnessSlices: z
      .object({
        maxLeanShift: z.number().min(0).max(0.1),
        maxExtremeLeanRise: z.number().min(0).max(0.05),
        maxTopicShift: z.number().min(0).max(0.25),
        maxRiskyRise: z.number().min(0).max(0.05),
        action: z.literal("stop"),
      })
      .strict(),
    ctr: z
      .object({
        maxLiftPp: z.number().min(0).max(100),
        action: z.enum(["stop", "review"]),
      })
      .strict()
      .optional(),
  })
  .strict();

export type ExperimentGuardrails = z.infer<typeof ExperimentGuardrailSchema>;

export const ExperimentTemplateSchema = z
  .object({
    name: z.string().min(3).max(120),
    hypothesis: z.string().min(10).max(1000),
    owner: z.string().min(1).max(80).optional(),
    primaryMetric: z.enum(NORTH_STAR_METRIC_IDS),
    secondaryMetrics: z.array(z.enum(NORTH_STAR_METRIC_IDS)).optional(),
    guardrails: ExperimentGuardrailSchema,
    stopConditions: z.array(z.string().min(3)).min(1),
    durationDays: z.number().int().min(1).max(90),
    minimumSampleSize: z.number().int().min(30).optional(),
    fairnessReviewRequired: z.literal(true),
  })
  .strict();
export type ExperimentTemplate = z.infer<typeof ExperimentTemplateSchema>;

export function defaultExperimentTemplate(): ExperimentTemplate {
  return {
    name: "example-ranking-change",
    hypothesis: "State the change and the expected improvement in comprehension, diversity or correction outcomes (never CTR alone).",
    primaryMetric: "cluster_comprehension",
    secondaryMetrics: ["source_diversity", "correction_rate"],
    guardrails: {
      sourceDiversity: { minTopOutletShareGuard: 0.05, maxTopOutletShare: 0.45, action: "stop" },
      correctionRate: { maxCorrectionRate: 0.02, maxPropagationMinutes: 30, action: "stop" },
      fairnessSlices: { maxLeanShift: 0.05, maxExtremeLeanRise: 0.05, maxTopicShift: 0.15, maxRiskyRise: 0.02, action: "stop" },
      ctr: { maxLiftPp: 10, action: "review" },
    },
    stopConditions: [
      "Stop if source diversity guardrail is breached (top outlet share > maxTopOutletShare).",
      "Stop if a fairness slice moves past its limit (lean, extreme lean, topic or risky stories).",
      "Stop if correction rate exceeds maxCorrectionRate or propagation exceeds maxPropagationMinutes.",
      "Stop if any safety/risk block or moderation overturn spike is observed.",
    ],
    durationDays: 14,
    minimumSampleSize: 100,
    fairnessReviewRequired: true,
  };
}

export interface ExperimentTemplateValidation {
  ok: boolean;
  errors: string[];
  template: ExperimentTemplate | null;
  rules: { primaryMetricMustBeNorthStar: true; ctrGuardrailOnly: true; diversityGuardrailRequired: true; correctionGuardrailRequired: true; fairnessSlicesRequired: true };
}

/** Validate an experiment template: north-star primary metric, mandatory diversity + correction guardrails, CTR guardrail only. */
export function validateExperimentTemplate(input: unknown): ExperimentTemplateValidation {
  const errors: string[] = [];
  const obj = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const primary = obj.primaryMetric;
  if (primary === "ctr" || (typeof primary === "string" && GUARDRAIL_METRIC_IDS.includes(primary as (typeof GUARDRAIL_METRIC_IDS)[number]))) {
    errors.push(`primaryMetric "${String(primary)}" is a guardrail metric only; experiments must use a north-star metric (${NORTH_STAR_METRIC_IDS.join(", ")})`);
  }
  const guardrails = (obj.guardrails && typeof obj.guardrails === "object" ? obj.guardrails : {}) as Record<string, unknown>;
  if (!guardrails.sourceDiversity || typeof guardrails.sourceDiversity !== "object") errors.push("guardrails.sourceDiversity is required (diversity guardrail)");
  if (!guardrails.correctionRate || typeof guardrails.correctionRate !== "object") errors.push("guardrails.correctionRate is required (correction-rate guardrail)");
  if (!guardrails.fairnessSlices || typeof guardrails.fairnessSlices !== "object") errors.push("guardrails.fairnessSlices is required (lean, extreme lean, topic and risk limits)");
  const parsed = ExperimentTemplateSchema.safeParse(input);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const msg = `${issue.path.join(".") || "(root)"}: ${issue.message}`;
      if (!errors.some((e) => e.includes(msg.split(":")[0]))) errors.push(msg);
    }
  }
  return {
    ok: errors.length === 0 && parsed.success,
    errors: [...new Set(errors)],
    template: errors.length === 0 && parsed.success ? parsed.data : null,
    rules: { primaryMetricMustBeNorthStar: true, ctrGuardrailOnly: true, diversityGuardrailRequired: true, correctionGuardrailRequired: true, fairnessSlicesRequired: true },
  };
}

/** A trial of new weights for one preset, shown in random time slots (PRJ-6209). */
export const RankingExperimentPlanSchema = ExperimentTemplateSchema.extend({
  /** The only main metric that can be read from the ranking itself. The others need readers or time. */
  primaryMetric: z.literal("source_diversity"),
  preset: z.enum(PRESET_NAMES),
  weights: z.partialRecord(z.enum(RANK_FACTORS), z.number().min(0).max(1)).refine((w) => Object.values(w).some((v) => (v ?? 0) > 0), "at least one weight must be above 0"),
  slotHours: z.number().int().min(1).max(24).default(8),
}).strict();
export type RankingExperimentPlan = z.infer<typeof RankingExperimentPlanSchema>;

export const RankingExperimentRequestSchema = z.discriminatedUnion("step", [
  z.object({ step: z.literal("register"), plan: RankingExperimentPlanSchema }).strict(),
  z.object({ step: z.literal("start"), planHash: z.string().regex(/^[0-9a-f]{64}$/), fairnessReview: z.string().trim().min(20).max(1000) }).strict(),
  z.object({ step: z.literal("stop"), reason: z.string().trim().min(5).max(300) }).strict(),
]);

export const RANKING_QUALITY_SPEC = {
  version: RANKING_QUALITY_VERSION,
  northStar: RANKING_NORTH_STAR_METRICS,
  guardrails: RANKING_GUARDRAIL_METRICS,
  experimentRules: [
    "primaryMetric must be one of cluster_comprehension, source_diversity or correction_rate (CTR is guardrail only).",
    "guardrails.sourceDiversity, guardrails.correctionRate and guardrails.fairnessSlices are mandatory with stop/review actions.",
    "stopConditions must be non-empty and include diversity + correction breach conditions.",
    "fairnessReviewRequired is always true; experiment results are reviewed against diversity and correction guardrails before any rollout.",
  ],
  defaultTemplate: defaultExperimentTemplate,
} as const;
