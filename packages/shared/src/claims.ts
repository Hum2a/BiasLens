/** Typed schema for atomic claims extracted from headline/excerpt metadata (PRJ-5651, PRJ-5652). */
import { z } from "zod";

export const CLAIMS_VERSION = "claims-v1" as const;
/** Below this, the main verb was a guess ("strikes", "plans" may be nouns), so nothing may act on the claim. */
export const CLAIM_MIN_CONFIDENCE = 0.7;

export const ClaimModalitySchema = z.enum(["asserted", "alleged", "predicted"]);
export type ClaimModality = z.infer<typeof ClaimModalitySchema>;

export const ClaimAttributionTypeSchema = z.enum(["outlet_assertion", "attributed_quote", "allegation", "reported_claim"]);
export type ClaimAttributionType = z.infer<typeof ClaimAttributionTypeSchema>;

export const ClaimAttributionSchema = z
  .object({
    type: ClaimAttributionTypeSchema,
    /** Who makes the claim, verbatim from the text; null when the text does not say. */
    speaker: z.string().min(1).max(120).nullable(),
    verb: z.string().max(40).nullable(),
    /** How firmly the attribution verb presents the claim: "confirms" is strong, "says" neutral, "claims" weak. */
    strength: z.enum(["strong", "neutral", "weak"]).nullable(),
  })
  .strict();

export const AtomicClaimSchema = z
  .object({
    claimId: z.string().regex(/^clm_[a-f0-9]{16}$/),
    field: z.enum(["headline", "excerpt"]),
    /** Offsets into the field; `text` is exactly field.slice(start, end). */
    start: z.number().int().min(0),
    end: z.number().int().min(1),
    text: z.string().min(3).max(400),
    subject: z.string().min(1).max(240),
    /** True when the subject is carried over from the clause before ("kills two and injures five"). */
    subjectInherited: z.boolean(),
    predicate: z.string().min(1).max(60),
    object: z.string().max(400).nullable(),
    values: z.array(z.object({ kind: z.string(), raw: z.string(), canonical: z.string() }).strict()).max(12),
    time: z.string().max(80).nullable(),
    location: z.string().max(80).nullable(),
    modality: ClaimModalitySchema,
    negated: z.boolean(),
    attribution: ClaimAttributionSchema,
    confidence: z.number().min(0).max(1),
  })
  .strict()
  .refine((c) => c.end > c.start && c.end - c.start === c.text.length, { message: "span does not match text length" });
export type AtomicClaim = z.infer<typeof AtomicClaimSchema>;

export interface QuarantinedClaim {
  field: "headline" | "excerpt";
  text: string;
  reasons: string[];
}

export interface ClaimExtraction {
  version: typeof CLAIMS_VERSION;
  claims: AtomicClaim[];
  /** Candidates that failed validation twice. They are reported, never used. */
  quarantined: QuarantinedClaim[];
  provenance: { version: typeof CLAIMS_VERSION; rule: string; inputHash: string };
}
