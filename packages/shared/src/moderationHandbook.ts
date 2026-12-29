/** Internal moderation & fairness handbook helpers: calibration scoring and weekly QA sampling (PRJ-6226). */
import { hashText64 } from "./memeDedupe";

export const MODERATION_HANDBOOK_VERSION = "moderation-handbook-v1";
export const MODERATION_HANDBOOK_DOC_VERSION = "1.0";
/** New moderators must score at least 85% on the calibration set before taking live decisions. */
export const MODERATOR_CALIBRATION_PASS_THRESHOLD = 0.85;
export const WEEKLY_QA_SAMPLE_SIZE = 5;
export const WEEKLY_QA_CADENCE = "weekly";

export interface ModeratorCalibrationCase {
  id: string;
  scenario: string;
  options: string[];
  answer: string;
  policyRef: string;
  rationale: string;
}

export interface ModeratorCalibrationResult {
  version: string;
  total: number;
  correct: number;
  missed: string[];
  score: number;
  passThreshold: number;
  passed: boolean;
  policyRefsToReview: string[];
}

/** Score a moderator's calibration answers against the answer key; pass threshold defaults to 85%. */
export function scoreModeratorCalibration(
  responses: Record<string, string>,
  key: { cases: Pick<ModeratorCalibrationCase, "id" | "answer" | "policyRef">[] },
  opts: { passThreshold?: number } = {},
): ModeratorCalibrationResult {
  const passThreshold = opts.passThreshold ?? MODERATOR_CALIBRATION_PASS_THRESHOLD;
  const cases = key.cases ?? [];
  const total = cases.length;
  const missed: string[] = [];
  const policyRefs = new Set<string>();
  let correct = 0;
  for (const c of cases) {
    const given = String(responses?.[c.id] ?? "").trim();
    if (given === c.answer) correct++;
    else {
      missed.push(c.id);
      policyRefs.add(c.policyRef);
    }
  }
  const score = total > 0 ? Math.round((correct / total) * 10000) / 10000 : 0;
  return {
    version: MODERATION_HANDBOOK_VERSION,
    total,
    correct,
    missed,
    score,
    passThreshold,
    passed: total > 0 && correct / total >= passThreshold,
    policyRefsToReview: [...policyRefs].sort(),
  };
}

export interface WeeklyQaSampleResult<T> {
  version: string;
  cadence: string;
  weekStart: string;
  sampleSize: number;
  eligible: number;
  selected: T[];
  reviewStatus: "pending_review";
  checklist: string[];
  method: string;
}

/** Deterministically select a weekly QA sample of moderation decisions for second-review (5 per week default). */
export function selectWeeklyQaSample<T extends { id: string }>(
  decisions: T[],
  opts: { weekStart: string; sampleSize?: number },
): WeeklyQaSampleResult<T> {
  const sampleSize = Math.max(1, Math.min(50, Math.floor(opts.sampleSize ?? WEEKLY_QA_SAMPLE_SIZE)));
  const weekStart = String(opts.weekStart ?? "");
  const ranked = [...decisions]
    .map((d) => ({ d, rank: hashText64(`${weekStart}|${d.id}`) }))
    .sort((a, b) => a.rank.localeCompare(b.rank) || a.d.id.localeCompare(b.d.id))
    .slice(0, sampleSize)
    .map((x) => x.d);
  return {
    version: MODERATION_HANDBOOK_VERSION,
    cadence: WEEKLY_QA_CADENCE,
    weekStart,
    sampleSize,
    eligible: decisions.length,
    selected: ranked,
    reviewStatus: "pending_review",
    checklist: [
      "Policy reference cited and matches the decision",
      "Reason recorded in plain language without personal data",
      "Both versions/outlet headlines shown for label or cluster decisions",
      "Appeal/takedown path offered where applicable",
      "Disparity flag reviewed if slice overturns exceed threshold",
    ],
    method: "deterministic hash sample keyed by weekStart + decision id (repeatable for audit)",
  };
}
