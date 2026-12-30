import { MEMEABILITY_RISK_DEMOTE_SCORE, RUBRIC_VERSION, type ScoreObject } from "@biaslens/shared";
import { computeFreshness, type ScoreInput } from "./scoring";

/** Scores one story. The word-list scorer is the default; anything else (such as a model) must return the same shape. */
export type Scorer = (input: ScoreInput, now: Date) => ScoreObject;

/** Stored stories scored again per update, so that a new rubric spreads over several updates and not one large write. */
export const RESCORES_PER_UPDATE = 200;

export type StaleReason = "scorer_failed" | "older_rubric";

/** Why these scores should not be taken as current, or null. */
export function scoreStaleness(scores: ScoreObject | null | undefined): { reason: StaleReason; since: string } | null {
  if (!scores) return null;
  if (scores.stale) return scores.stale;
  return scores.rubricVersion === RUBRIC_VERSION ? null : { reason: "older_rubric", since: scores.computedAt };
}

/** Used when a story has never been scored. The risk is high enough to keep it out of meme picks until it has been. */
function unscored(input: ScoreInput, now: Date): ScoreObject {
  const none = { score: 0, confidence: 0, signals: [] };
  const fresh = computeFreshness(input.publishedAt, input.fetchedAt, input.topics, now);
  return {
    rubricVersion: RUBRIC_VERSION,
    computedAt: now.toISOString(),
    inputsHash: "unscored",
    bias: { ...none, label: "Lean estimate" },
    virality: none,
    memeability: none,
    freshness: { score: fresh.score, confidence: fresh.confidence, signals: [fresh.signal] },
    risk: { score: MEMEABILITY_RISK_DEMOTE_SCORE, confidence: 0, flags: [{ type: "unscored", evidence: "scoring failed, so nothing is known about this story yet" }] },
  };
}

/** Scores a story. If the scorer fails, the story keeps its last scores and is flagged, so it can still be ranked. */
export function scoreOrFlag(scorer: Scorer, input: ScoreInput, previous: ScoreObject | undefined, now: Date): ScoreObject {
  try {
    return scorer(input, now);
  } catch {
    return { ...(previous ?? unscored(input, now)), stale: previous?.stale ?? { reason: "scorer_failed", since: now.toISOString() } };
  }
}
