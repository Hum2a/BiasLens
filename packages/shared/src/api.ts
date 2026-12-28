import { z } from "zod";
import { PRESET_NAMES } from "./schemas";

export const SearchQuerySchema = z.object({
  q: z.string().max(200).optional(),
  preset: z.enum(PRESET_NAMES).optional(),
  topic: z.string().max(40).optional(),
  sourceId: z.string().max(80).optional(),
  since: z.string().optional(),
  until: z.string().optional(),
  minBias: z.coerce.number().min(-100).max(100).optional(),
  maxBias: z.coerce.number().min(-100).max(100).optional(),
  minMeme: z.coerce.number().min(0).max(100).optional(),
  maxRisk: z.coerce.number().min(0).max(100).optional(),
  lifecycle: z.string().optional(),
  mode: z.enum(["compact", "full"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  cursor: z.string().optional(),
});
export type SearchQuery = z.infer<typeof SearchQuerySchema>;

export const WeightsSchema = z.record(z.number().min(0).max(1));

export const RankRequestSchema = z.object({
  preset: z.enum(PRESET_NAMES).optional(),
  weights: WeightsSchema.optional(),
  filters: SearchQuerySchema.partial().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  mode: z.enum(["compact", "full"]).optional(),
  explain: z.boolean().optional(),
});
export type RankRequest = z.infer<typeof RankRequestSchema>;

export const PickRequestSchema = z.object({
  preset: z.enum(PRESET_NAMES).optional(),
  filters: SearchQuerySchema.partial().optional(),
  allowRisky: z.boolean().optional(),
  excludeStoryIds: z.array(z.string()).max(100).optional(),
  mode: z.enum(["compact", "full"]).optional(),
  agentContext: z.string().max(500).optional(),
});
export type PickRequest = z.infer<typeof PickRequestSchema>;

export const ClaimRequestSchema = z.object({
  intent: z.enum(["meme", "research", "other"]).optional(),
  ttlSeconds: z.number().int().min(60).max(14400).optional(),
  idempotencyKey: z.string().max(200).optional(),
});
export type ClaimRequest = z.infer<typeof ClaimRequestSchema>;

export const FeedbackRequestSchema = z.object({
  storyId: z.string().min(1),
  claimId: z.string().optional(),
  reasonCode: z.enum(["dud", "stale", "risky", "duplicate", "great", "unsafe", "wrong_facts", "other"]),
  outcome: z.enum(["posted", "draft", "rejected"]).optional(),
  postedUrl: z.string().url().optional(),
  note: z.string().max(1000).optional(),
  idempotencyKey: z.string().max(200).optional(),
});
export type FeedbackRequest = z.infer<typeof FeedbackRequestSchema>;

export const HandoffRequestSchema = z.object({
  storyId: z.string().min(1),
  claimId: z.string().optional(),
  preset: z.enum(PRESET_NAMES).optional(),
  format: z.string().max(60).optional(),
  tone: z.string().max(60).optional(),
});
export type HandoffRequest = z.infer<typeof HandoffRequestSchema>;

export const CaptionValidateRequestSchema = z.object({
  text: z.string().min(1).max(5000),
  sourceUrl: z.string().url().optional(),
});
