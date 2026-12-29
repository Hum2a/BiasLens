/** Meme outcome feedback loop: drafted/posted/performed/flopped with bucket-only display and calibration notes (PRJ-5973). */
import { z } from "zod";
import { hashText64 } from "./memeDedupe";

export const MEME_OUTCOME_VERSION = "meme-outcome-v1";
export const MEME_OUTCOME_STATES = ["drafted", "posted", "performed", "flopped"] as const;
export type MemeOutcomeState = (typeof MEME_OUTCOME_STATES)[number];
export const PERFORMANCE_BUCKETS = ["unrated", "flopped", "steady", "performed"] as const;
export type PerformanceBucket = (typeof PERFORMANCE_BUCKETS)[number];

const metricsNumber = z.number().int().min(0).max(1_000_000_000);

export const MemeOutcomeMetricsSchema = z.object({
  views: metricsNumber.optional(),
  likes: metricsNumber.optional(),
  comments: metricsNumber.optional(),
  shares: metricsNumber.optional(),
  saves: metricsNumber.optional(),
});
export type MemeOutcomeMetrics = z.infer<typeof MemeOutcomeMetricsSchema>;

export const MemeOutcomeInputSchema = z
  .object({
    storyId: z.string().regex(/^st_[a-z0-9]+$/),
    claimId: z.string().regex(/^clm_[a-z0-9]+$/).nullable().optional(),
    state: z.enum(MEME_OUTCOME_STATES),
    postedUrl: z.string().url().nullable().optional(),
    platform: z.string().min(1).max(60).nullable().optional(),
    metrics: MemeOutcomeMetricsSchema.optional(),
    note: z.string().max(500).nullable().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.state !== "drafted" && !val.postedUrl) {
      ctx.addIssue({ code: "custom", path: ["postedUrl"], message: "postedUrl is required for posted/performed/flopped outcomes (posted items must link out)" });
    }
  });
export type MemeOutcomeInput = z.infer<typeof MemeOutcomeInputSchema>;

export interface MemeOutcome {
  version: string;
  outcomeId: string;
  storyId: string;
  clusterId: string | null;
  agent: string;
  claimId: string | null;
  state: MemeOutcomeState;
  postedUrl: string | null;
  performanceBucket: PerformanceBucket;
  platform: string | null;
  metrics: MemeOutcomeMetrics | null;
  note: string | null;
  createdAt: string;
}

export type MemeOutcomePublicView = Omit<MemeOutcome, "metrics"> & { hasMetrics: boolean };

/** Derive a coarse performance bucket (never exact vanity counts) from optional metrics or explicit state. */
export function computePerformanceBucket(input: { state: MemeOutcomeState; metrics?: MemeOutcomeMetrics | null }): PerformanceBucket {
  const m = input.metrics;
  if (!m) {
    if (input.state === "performed") return "performed";
    if (input.state === "flopped") return "flopped";
    return "unrated";
  }
  const views = Number(m.views ?? 0);
  const interactions = Number(m.likes ?? 0) + Number(m.comments ?? 0) + Number(m.shares ?? 0) + Number(m.saves ?? 0);
  if (views > 0) {
    const rate = interactions / views;
    if (rate >= 0.05 || Number(m.shares ?? 0) >= 20) return "performed";
    if ((rate <= 0.01 && interactions <= 2) || (views >= 200 && interactions === 0)) return "flopped";
    return "steady";
  }
  if (interactions >= 20 || Number(m.shares ?? 0) >= 10) return "performed";
  if (interactions <= 1) return "flopped";
  return "steady";
}

export function buildMemeOutcome(
  req: MemeOutcomeInput,
  ctx: { agent: string; now: Date; clusterId: string | null; outcomeId?: string },
): MemeOutcome {
  const createdAt = ctx.now.toISOString();
  const metrics = req.metrics ? { ...req.metrics } : null;
  const performanceBucket = computePerformanceBucket({ state: req.state, metrics });
  const seed = JSON.stringify({ agent: ctx.agent, storyId: req.storyId, claimId: req.claimId ?? null, state: req.state, postedUrl: req.postedUrl ?? null, platform: req.platform ?? null, metrics, note: req.note ?? null, createdAt });
  const outcomeId = ctx.outcomeId ?? `mo_${hashText64(seed).slice(0, 16)}`;
  return {
    version: MEME_OUTCOME_VERSION,
    outcomeId,
    storyId: req.storyId,
    clusterId: ctx.clusterId,
    agent: ctx.agent,
    claimId: req.claimId ?? null,
    state: req.state,
    postedUrl: req.postedUrl ?? null,
    performanceBucket,
    platform: req.platform ?? null,
    metrics,
    note: req.note?.trim() ? req.note.trim().slice(0, 500) : null,
    createdAt,
  };
}

/** Public outcome view hides exact metric counts; consumers see the bucket and posted link only. */
export function publicMemeOutcomeView(outcome: MemeOutcome): MemeOutcomePublicView {
  const { metrics, ...rest } = outcome;
  return { ...rest, hasMetrics: Boolean(metrics) };
}

export interface MemeOutcomeCalibration {
  version: string;
  storyId: string | null;
  signal: "no_data" | "pending" | "positive" | "negative" | "mixed";
  note: string;
  counts: { total: number; drafted: number; posted: number; performed: number; flopped: number; buckets: Record<PerformanceBucket, number> };
  updatedAt: string | null;
}

/** Build the score-explainer calibration note from outcome feedback (bucket-based, no exact metrics). */
export function buildOutcomeCalibration(outcomes: Pick<MemeOutcome, "state" | "performanceBucket" | "createdAt">[], storyId: string | null = null): MemeOutcomeCalibration {
  const counts = {
    total: outcomes.length,
    drafted: 0,
    posted: 0,
    performed: 0,
    flopped: 0,
    buckets: { unrated: 0, flopped: 0, steady: 0, performed: 0 } as Record<PerformanceBucket, number>,
  };
  let updatedAt: string | null = null;
  for (const o of outcomes) {
    counts[o.state]++;
    counts.buckets[o.performanceBucket]++;
    if (!updatedAt || o.createdAt > updatedAt) updatedAt = o.createdAt;
  }
  const positive = counts.buckets.performed;
  const negative = counts.buckets.flopped;
  let signal: MemeOutcomeCalibration["signal"] = "no_data";
  let note: string;
  if (counts.total === 0) {
    note = "No meme outcome feedback yet; memeability score is uncalibrated for this story — treat it as a directional estimate.";
  } else {
    const pending = counts.drafted + counts.posted + counts.buckets.unrated + counts.buckets.steady;
    if (positive === 0 && negative === 0) {
      signal = pending > 0 ? "pending" : "no_data";
      note = "Outcome feedback recorded (drafted/posted) but not yet rated performed/flopped; calibration is pending.";
    } else if (positive > negative) {
      signal = negative > 0 ? "mixed" : "positive";
      note = `Calibration: ${positive} performed vs ${negative} flopped outcome${negative === 1 ? "" : "s"} reported; memeability is directionally supported, but verify format/fit before reuse.`;
    } else if (negative > positive) {
      signal = positive > 0 ? "mixed" : "negative";
      note = `Calibration: ${negative} flopped vs ${positive} performed outcome${positive === 1 ? "" : "s"} reported; lower confidence in memeability for this story and review format/fit.`;
    } else {
      signal = "mixed";
      note = `Calibration: outcome reports are evenly split (${positive} performed, ${negative} flopped); memeability remains uncertain.`;
    }
  }
  return { version: MEME_OUTCOME_VERSION, storyId, signal, note, counts, updatedAt };
}
