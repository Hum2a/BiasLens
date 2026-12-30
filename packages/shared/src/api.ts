import { RANK_FACTORS } from "./rankingContract";
import { z } from "zod";
import { PRESET_NAMES } from "./schemas";

export const SearchQuerySchema = z.object({
  q: z.string().max(200).optional(),
  preset: z.enum(PRESET_NAMES).optional(),
  topic: z.string().max(40).optional(),
  sourceId: z.string().max(400).optional(),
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
  sort: z.enum(["relevance", "recency", "spread"]).optional(),
  language: z.string().regex(/^[a-z]{2}$/i).optional(),
  /** Also searches stories older than the live window. Done anyway when nothing recent matches. */
  older: z.enum(["true", "false"]).transform((v) => v === "true").or(z.boolean()).optional(),
  /** Adds counts of matching stories by topic, outlet and language. */
  facets: z.enum(["true", "false"]).transform((v) => v === "true").or(z.boolean()).optional(),
});
export type SearchQuery = z.infer<typeof SearchQuerySchema>;

/** A misspelled name is refused, because ignoring it would rank by something else without saying so. */
export const WeightsSchema = z.record(z.string(), z.number().min(0).max(1)).superRefine((w, ctx) => {
  for (const k of Object.keys(w)) if (!(RANK_FACTORS as readonly string[]).includes(k)) ctx.addIssue({ code: "custom", path: [k], message: `is not a ranking factor. Use one of ${RANK_FACTORS.join(", ")}` });
});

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
  /** Cooldown override (PRJ-5873): explicit flag + reason required, audit-logged. */
  ignoreCooldown: z.boolean().optional(),
  cooldownReason: z.string().max(300).optional(),
});
export type PickRequest = z.infer<typeof PickRequestSchema>;

export const ClaimRequestSchema = z.object({
  intent: z.enum(["meme", "research", "other"]).optional(),
  ttlSeconds: z.number().int().min(60).max(14400).optional(),
  /** Optional scheduled-post target slot: ISO with offset/Z or naive YYYY-MM-DDTHH:mm = Europe/London (PRJ-5887). */
  targetSlot: z.string().max(80).optional(),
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
  angleId: z.string().min(1).max(80).optional(),
  angleOutcome: z.enum(["used", "rejected"]).optional(),
  rejectionReason: z.string().min(1).max(200).optional(),
  briefVersion: z.string().min(1).max(40).optional(),
  /** Caption A/B variant used/posted (PRJ-5897); style derived from brief variant when omitted. */
  captionVariantId: z.string().min(1).max(120).optional(),
  captionStyle: z.string().min(1).max(60).optional(),
  idempotencyKey: z.string().max(200).optional(),
});
export type FeedbackRequest = z.infer<typeof FeedbackRequestSchema>;

export const HandoffRequestSchema = z.object({
  storyId: z.string().min(1),
  claimId: z.string().optional(),
  preset: z.enum(PRESET_NAMES).optional(),
  format: z.string().max(60).optional(),
  tone: z.string().max(60).optional(),
  /** Optional caption submitted for meme-level fingerprint dedupe (PRJ-5872) and caption version 1 (PRJ-5886). */
  caption: z.string().max(2200).optional(),
  /** Selected caption A/B variant id from the brief (PRJ-5897); unknown ids are rejected. */
  captionVariantId: z.string().min(1).max(120).optional(),
  /** Cooldown override (PRJ-5873): explicit flag + reason required, audit-logged. */
  ignoreCooldown: z.boolean().optional(),
  cooldownReason: z.string().max(300).optional(),
  /** Optional scheduled-post target slot: ISO with offset/Z or naive YYYY-MM-DDTHH:mm = Europe/London (PRJ-5887). */
  targetSlot: z.string().max(80).optional(),
});
export type HandoffRequest = z.infer<typeof HandoffRequestSchema>;

/** Edit-back caption sync from the meme tool before posting (PRJ-5886). */
export const CaptionSyncRequestSchema = z.object({
  caption: z.string().min(1).max(2200),
  /** Optional A/B variant attribution carried from the brief; unknown ids are rejected. */
  variantId: z.string().min(1).max(120).optional(),
  style: z.string().min(1).max(60).optional(),
  note: z.string().max(300).optional(),
});
export type CaptionSyncRequest = z.infer<typeof CaptionSyncRequestSchema>;

export const CaptionValidateRequestSchema = z.object({
  text: z.string().min(1).max(5000),
  sourceUrl: z.string().url().optional(),
  /** The story the caption is about, so its real quotes are allowed. */
  storyId: z.string().regex(/^st_[a-z0-9]+$/).optional(),
});

export const GetStoriesBatchSchema = z.object({
  ids: z.array(z.string().min(1).max(120)).min(1).max(50),
  mode: z.enum(["compact", "full"]).optional(),
});
export type GetStoriesBatchRequest = z.infer<typeof GetStoriesBatchSchema>;

export const ClaimBatchSchema = z.object({
  storyIds: z.array(z.string().min(1).max(120)).min(1).max(20),
  intent: z.enum(["meme", "research", "other"]).optional(),
  ttlSeconds: z.number().int().min(60).max(14400).optional(),
  idempotencyKey: z.string().max(200).optional(),
});
export type ClaimBatchRequest = z.infer<typeof ClaimBatchSchema>;

export const AdminIssueKeySchema = z.object({
  agent: z.string().min(1).max(64).regex(/^[a-zA-Z0-9._-]+$/),
  scopes: z.array(z.string().min(1).max(40)).min(1).max(10),
  expiresInDays: z.number().int().min(1).max(3650).optional(),
  label: z.string().max(80).optional(),
  /** Why this is not a suspended agent coming back, when its name or owner matches one (PRJ-6184). */
  notEvasion: z.string().trim().min(10).max(300).optional(),
  /** Optional agent identity profile (name/owner/purpose/contact) stored with key + claim snapshots (PRJ-5867). */
  profile: z
    .object({
      name: z.string().min(1).max(80),
      owner: z.string().max(80).optional(),
      purpose: z.string().max(160).optional(),
      contact: z.string().max(120).optional(),
    })
    .optional(),
});
export type AdminIssueKeyRequest = z.infer<typeof AdminIssueKeySchema>;
