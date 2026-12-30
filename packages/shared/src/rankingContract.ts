/** What a ranking promises to the agents that use it (PRJ-5731, PRJ-5735). Words and worked example: docs/architecture/RANKING_CONTRACT.md */
import { z } from "zod";

export const RANKING_CONTRACT_VERSION = "ranking-contract-v1";

/** Everything a preset or a caller can give weight to, in the order it is added up. */
export const RANK_FACTORS = ["freshness", "virality", "memeability", "diversity", "riskInverse", "absurdity", "fandom", "positivity", "authority", "confidence", "ukRelevance"] as const;
export type RankFactor = (typeof RANK_FACTORS)[number];

const points = z.number().min(0).max(100);
/** The stored numbers a story group needs before it can be ranked. A group that fails is left out, never guessed at. */
export const RankableScoresSchema = z.object({
  bias: z.number().min(-100).max(100),
  virality: points,
  memeability: points,
  freshness: points,
  risk: points,
  diversity: points,
  authority: points.optional(),
});
