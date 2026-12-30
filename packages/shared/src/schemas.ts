import { z } from "zod";
import { BriefImagesSchema, StoryImageSchema } from "./briefImages";

export const CONTRACT_VERSION = "1.0" as const;
export const RUBRIC_VERSION = "scores-v1" as const;
export const LEAN_RUBRIC_VERSION = "lean-v1" as const;

export const SCORE_MODES = ["compact", "full"] as const;
export type ScoreMode = (typeof SCORE_MODES)[number];

export const LICENCE_STATUSES = [
  "open_feed",
  "api_free",
  "api_key_free_tier",
  "licensed",
  "metadata_only",
  "licensed_wire",
  /** The publisher's own terms rule out this use. Never enabled, and stories already stored are hidden (PRJ-6161). */
  "terms_forbid",
  "unknown",
] as const;
export type LicenceStatus = (typeof LICENCE_STATUSES)[number];

export const IMAGE_RIGHTS = ["none", "unknown", "licensed", "cc0", "owned", "generated"] as const;
export type ImageRights = (typeof IMAGE_RIGHTS)[number];

export const FEED_KINDS = ["rss", "atom", "json", "sitemap", "gdelt", "guardian"] as const;
export type FeedKind = (typeof FEED_KINDS)[number];

/** Agent identity profile attached to keys and snapshotted internally on claims (PRJ-5867). */
export const AgentProfileSchema = z.object({
  name: z.string().min(1).max(80),
  owner: z.string().max(80).optional(),
  purpose: z.string().max(160).optional(),
  contact: z.string().max(120).optional(),
});
export type AgentProfile = z.infer<typeof AgentProfileSchema>;

export const LIFECYCLES = ["ingested", "active", "archived", "takedown", "quarantined"] as const;
export type Lifecycle = (typeof LIFECYCLES)[number];

export const CLUSTER_LIFECYCLES = ["breaking", "developing", "settled", "archived", "takedown", "quarantined"] as const;
export type ClusterLifecycle = (typeof CLUSTER_LIFECYCLES)[number];

export const CLAIM_STATUSES = ["active", "released", "expired", "converted"] as const;
export type ClaimStatus = (typeof CLAIM_STATUSES)[number];

export const FEEDBACK_REASONS = ["dud", "stale", "risky", "duplicate", "great", "unsafe", "wrong_facts", "other"] as const;
export const FEEDBACK_OUTCOMES = ["posted", "draft", "rejected"] as const;
export const PRESET_NAMES = ["balanced", "breaking", "meme-hunt", "lore-drop", "shitpost", "wholesome", "safe-viral", "deep-dive", "uk-audience"] as const;
export type PresetName = (typeof PRESET_NAMES)[number];

export const RightsSchema = z.object({
  licenceStatus: z.enum(LICENCE_STATUSES),
  excerptLimit: z.number().int().min(0).max(280),
  imageRights: z.enum(IMAGE_RIGHTS),
  attributionText: z.string().max(200).optional(),
  paywall: z.boolean(),
  /** Feed image, present only when the registry records licensed/owned/CC0 rights. Publisher images are never stored. */
  image: StoryImageSchema.optional(),
});
export type Rights = z.infer<typeof RightsSchema>;

export const ScoreSignalSchema = z.object({
  type: z.string(),
  term: z.string().optional(),
  direction: z.number().min(-1).max(1).optional(),
  weight: z.number().min(0).max(1).optional(),
  evidence: z.string().optional(),
  value: z.number().optional(),
  halfLife: z.number().optional(),
});
export type ScoreSignal = z.infer<typeof ScoreSignalSchema>;

const SubScoreSchema = z.object({
  score: z.number().int().min(0).max(100),
  confidence: z.number().min(0).max(1),
  signals: z.array(ScoreSignalSchema).optional(),
});
export const LeanAxisScoreSchema = z.object({
  score: z.number().min(-100).max(100),
  band: z.string(),
  confidence: z.number().min(0).max(1),
  anchors: z.array(z.string()),
  leftHits: z.number().int().min(0).optional(),
  rightHits: z.number().int().min(0).optional(),
  centreHits: z.number().int().min(0).optional(),
  trustHits: z.number().int().min(0).optional(),
  distrustHits: z.number().int().min(0).optional(),
});
export const LeanAxesSchema = z.object({
  version: z.string(),
  topicLean: LeanAxisScoreSchema,
  framingLean: LeanAxisScoreSchema,
  institutionalTrust: LeanAxisScoreSchema,
  neutralMidpoint: z.object({ value: z.number(), calibrated: z.boolean(), method: z.string(), tolerance: z.number() }),
  framingVsTopicGap: z.number(),
  separation: z.object({ topicVsFraming: z.number(), interpretation: z.string() }),
});
const BiasScoreSchema = z.object({
  score: z.number().int().min(-100).max(100),
  confidence: z.number().min(0).max(1),
  label: z.string(),
  signals: z.array(ScoreSignalSchema),
  /** Separate topic lean / framing lean / institutional trust axes + neutral midpoint (PRJ-5737/5740/5743). */
  axes: LeanAxesSchema.optional(),
});
/** Confidence interval contract: low <= point <= high, confidence 0..1 (PRJ-5733). */
export const IntervalSchema = z
  .object({
    point: z.number(),
    low: z.number(),
    high: z.number(),
    confidence: z.number().min(0).max(1),
    method: z.string().min(1),
  })
  .superRefine((v, ctx) => {
    if (v.low > v.high) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "interval low must be <= high", path: ["low"] });
    if (v.point < v.low || v.point > v.high) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "interval point must lie within [low, high]", path: ["point"] });
  });
export const UncertaintySchema = z.object({
  version: z.string(),
  bias: IntervalSchema,
  virality: IntervalSchema,
  memeability: IntervalSchema,
  freshness: IntervalSchema,
  risk: IntervalSchema,
});
export type ScoreInterval = z.infer<typeof IntervalSchema>;

export const CheckWorthinessSchema = z.object({
  version: z.string(),
  score: z.number().min(0).max(100),
  band: z.enum(["high", "medium", "low"]),
  reasons: z.array(
    z.object({
      feature: z.enum(["checkability", "potential_harm", "novelty", "public_interest", "virality"]),
      value: z.number().min(0).max(100),
      weight: z.number().min(0).max(1),
      contribution: z.number(),
      evidence: z.array(z.string()),
    }),
  ),
  provenance: z.object({ version: z.string(), rule: z.string(), computedAt: z.string().optional() }),
});

export const ControversySchema = z.object({
  version: z.string(),
  direction: z.enum(["punching_up", "punching_down", "neutral", "mixed"]),
  punchDirection: z.number().int().min(-100).max(100),
  upHits: z.number().int().min(0),
  downHits: z.number().int().min(0),
  targets: z.object({ powerful: z.array(z.string()), vulnerable: z.array(z.string()) }),
  controversyScore: z.number().min(0).max(100),
  band: z.enum(["low", "medium", "high"]),
  brandSafety: z.object({
    level: z.enum(["green", "amber", "red", "blocked"]),
    action: z.enum(["allow", "label_caution", "human_review", "exclude"]),
    reasons: z.array(z.string()),
  }),
  reviewTrigger: z.object({ required: z.boolean(), reasons: z.array(z.string()) }),
  hardBlock: z.boolean(),
  provenance: z.object({ version: z.string(), rule: z.string() }),
});

export const ScoreObjectSchema = z.object({
  rubricVersion: z.string(),
  computedAt: z.string().datetime(),
  inputsHash: z.string().min(8),
  /** Set when scoring failed and these are the last known scores (PRJ-6080). */
  stale: z.object({ reason: z.enum(["scorer_failed", "older_rubric"]), since: z.string().datetime() }).optional(),
  bias: BiasScoreSchema,
  virality: SubScoreSchema,
  memeability: SubScoreSchema,
  freshness: SubScoreSchema,
  sensationalism: SubScoreSchema.optional(),
  risk: z.object({
    score: z.number().int().min(0).max(100),
    confidence: z.number().min(0).max(1),
    flags: z.array(ScoreSignalSchema),
  }),
  /** Dominant-emotion subscale scores on every scored headline (PRJ-5750). */
  emotions: z
    .object({
      dominant: z.enum(["outrage", "fear", "joy", "disgust", "awe", "schadenfreude"]).nullable(),
      scores: z.record(z.string(), z.number().min(0).max(100)),
      confidence: z.number().min(0).max(1),
      cappedForUncertainty: z.boolean().optional(),
      rubricVersion: z.string(),
      evidence: z.array(z.object({ emotion: z.string(), term: z.string(), weight: z.number() })).optional(),
      /** Separate emotional charge of event vs framing subscales (PRJ-5752). */
      eventCharge: z.number().min(0).max(100).optional(),
      framingCharge: z.number().min(0).max(100).optional(),
      framingAmplification: z.number().min(-100).max(100).optional(),
      eventVsFraming: z
        .object({
          version: z.string(),
          event: z.object({ charge: z.number().min(0).max(100), evidence: z.array(z.string()), severityHits: z.number().int().min(0) }),
          framing: z.object({
            charge: z.number().min(0).max(100),
            exaggeration: z.number().min(0).max(100),
            curiosityGap: z.number().min(0).max(100),
            moralEmotional: z.number().min(0).max(100),
            evidence: z.array(z.string()),
          }),
          amplification: z.number().min(-100).max(100),
          cappedForUncertainty: z.boolean(),
        })
        .optional(),
    })
    .optional(),
  /** Confidence intervals and uncertainty (PRJ-5733). */
  uncertainty: UncertaintySchema.optional(),
  /** Claim check-worthiness scoring with inspectable feature reasons (PRJ-5655). */
  checkWorthiness: CheckWorthinessSchema.optional(),
  /** Controversy direction (punching up vs down), brand-safety ladder and review trigger (PRJ-5771). */
  controversy: ControversySchema.optional(),
  /** Separated freshness for event, article update and meme angle (PRJ-5785). */
  freshnessBreakdown: z
    .object({
      version: z.string(),
      topic: z.string(),
      halfLifeHours: z.number(),
      event: z.object({ at: z.string().nullable(), ageHours: z.number().nullable(), halfLifeHours: z.number(), score: z.number(), decay: z.string() }),
      article: z.object({ at: z.string().nullable(), ageHours: z.number().nullable(), halfLifeHours: z.number(), score: z.number(), decay: z.string() }),
      memeAngle: z.object({
        at: z.string().nullable(),
        ageHours: z.number().nullable(),
        halfLifeHours: z.number(),
        score: z.number(),
        resurfaced: z.boolean(),
        decay: z.string(),
      }),
    })
    .optional(),
});
export type ScoreObject = z.infer<typeof ScoreObjectSchema>;
export type BiasScore = z.infer<typeof BiasScoreSchema>;

export const UkCalendarHooksSchema = z.object({
  version: z.string(),
  score: z.number().min(0).max(100),
  categories: z.array(z.string()),
  hooks: z.array(
    z.object({
      category: z.string(),
      term: z.string(),
      label: z.string(),
      weight: z.number(),
      dateHint: z.string().nullable(),
    }),
  ),
});

export const PersonaEvidenceSpanSchema = z.object({
  term: z.string(),
  field: z.enum(["headline", "excerpt"]),
  start: z.number().int().min(0),
  end: z.number().int().min(0),
  text: z.string(),
  weight: z.number(),
});

export const RelatablePersonasSchema = z.object({
  version: z.string(),
  absurdity: z.object({ score: z.number().min(0).max(100), band: z.string(), evidence: z.array(PersonaEvidenceSpanSchema) }),
  relatability: z.object({ score: z.number().min(0).max(100), band: z.string(), evidence: z.array(PersonaEvidenceSpanSchema) }),
  personas: z.array(
    z.object({
      persona: z.enum(["commuter", "renter", "worker", "fan", "parent", "student"]),
      label: z.string(),
      score: z.number().min(0).max(100),
      band: z.enum(["high", "medium", "low", "none"]),
      evidence: z.array(PersonaEvidenceSpanSchema),
    }),
  ),
  tags: z.array(z.enum(["commuter", "renter", "worker", "fan", "parent", "student"])),
  topPersona: z.enum(["commuter", "renter", "worker", "fan", "parent", "student"]).nullable(),
  combination: z.object({
    version: z.string(),
    rule: z.string(),
    memeabilityContribution: z.number().min(0).max(100),
    absurdityWeight: z.number(),
    relatabilityWeight: z.number(),
  }),
});

export const AppliedOverrideSchema = z.object({
  overrideId: z.string(),
  targetType: z.enum(["verdict", "cluster", "topics", "biasLabel"]),
  value: z.unknown(),
  reason: z.string(),
  author: z.string(),
  createdAt: z.string().datetime(),
  expiresAt: z.string().datetime().nullable(),
});

export const NumericClaimSchema = z.object({
  kind: z.enum(["money", "percentage", "date", "quantity", "range", "number"]),
  raw: z.string(),
  field: z.enum(["headline", "excerpt"]),
  start: z.number().int().min(0),
  end: z.number().int().min(0),
  canonical: z.string(),
  value: z.number().optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  unit: z.string().optional(),
  currency: z.string().optional(),
});
export const NumericClaimsSchema = z.object({
  version: z.string(),
  claims: z.array(NumericClaimSchema),
  vague: z.array(z.object({ term: z.string(), field: z.enum(["headline", "excerpt"]), start: z.number().int().min(0), end: z.number().int().min(0) })),
  count: z.number().int().min(0),
});
export const NumericConflictSchema = z.object({
  version: z.string(),
  conflicts: z.array(
    z.object({
      key: z.string(),
      values: z.array(z.object({ storyId: z.string(), sourceId: z.string(), sourceName: z.string().optional(), raw: z.string(), value: z.number() })),
    }),
  ),
});
export const CorroborationSchema = z.object({
  version: z.string(),
  independentOriginCount: z.number().int().min(0),
  distinctSources: z.number().int().min(0),
  origins: z.array(
    z.object({
      originId: z.string(),
      kind: z.enum(["syndication_group", "owner_group", "outlet"]),
      ownerGroup: z.string(),
      sourceIds: z.array(z.string()),
      sourceNames: z.array(z.string()),
      attribution: z.string().optional(),
      storyIds: z.array(z.string()),
      confidence: z.number().min(0).max(1),
      /** Ownership graph provenance for owner-collapsed origins (PRJ-5707). */
      ownershipSource: z.string().optional(),
      effectiveFrom: z.string().optional(),
      effectiveTo: z.string().nullable().optional(),
    }),
  ),
  provenance: z.object({ version: z.string(), rule: z.string() }),
});

export const FandomRelevanceSchema = z.object({
  version: z.string(),
  hasFandom: z.boolean(),
  topFandom: z.string().nullable(),
  score: z.number().min(0).max(100),
  depth: z.object({
    band: z.enum(["deep_cut", "surface", "none"]),
    score: z.number().min(0).max(100),
    deepHits: z.number().int().min(0),
    surfaceHits: z.number().int().min(0),
    evidence: z.array(z.object({ term: z.string(), kind: z.enum(["surface", "deep"]), field: z.enum(["headline", "excerpt"]), start: z.number().int().min(0), end: z.number().int().min(0) })),
  }),
  spoilers: z.object({ flagged: z.boolean(), terms: z.array(z.string()), canonSensitivity: z.enum(["high", "medium", "low"]) }),
  communities: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      communitySize: z.number().int().min(0),
      postingCadencePerHour: z.number().min(0),
      score: z.number().min(0).max(100),
      depthScore: z.number().min(0).max(100),
      sizeScore: z.number().min(0).max(100),
      cadenceFitScore: z.number().min(0).max(100),
      evidence: z.array(z.object({ term: z.string(), kind: z.enum(["surface", "deep"]), field: z.enum(["headline", "excerpt"]), start: z.number().int().min(0), end: z.number().int().min(0) })),
    }),
  ),
});
export const NoveltySchema = z.object({
  version: z.string(),
  score: z.number().min(0).max(100),
  rawCorpusNovelty: z.number().min(0).max(100),
  maxSimilarity: z.number().min(0).max(1),
  nearestHeadline: z.string().nullable(),
  ageHours: z.number().min(0),
  halfLifeHours: z.number().min(0),
  decayFactor: z.number().min(0).max(1),
  resurfaced: z.boolean(),
  velocity: z.number().min(0).max(100),
  band: z.enum(["novel", "moderate", "rehashed", "stale"]),
  evidence: z.array(z.string()),
  provenance: z.object({ version: z.string(), rule: z.string(), computedAt: z.string() }),
});
export const AngleNoveltySchema = z.object({
  version: z.string(),
  classification: z.enum(["new_angle", "rehashed", "duplicate", "insufficient_context"]),
  score: z.number().min(0).max(100),
  novelTerms: z.array(z.string()),
  sharedTerms: z.array(z.string()),
  nearest: z.object({ headline: z.string(), similarity: z.number().min(0).max(1) }).nullable(),
  evidence: z.array(z.string()),
  provenance: z.object({ version: z.string(), rule: z.string(), computedAt: z.string() }),
});
export const OwnershipSchema = z.object({
  version: z.string(),
  groupId: z.string(),
  groupName: z.string(),
  matched: z.string().nullable(),
  effectiveFrom: z.string(),
  effectiveTo: z.string().nullable(),
  source: z.string(),
  asOf: z.string().datetime(),
});

export const SyndicationGraphEdgeSchema = z.object({
  groupId: z.string(),
  agency: z.string().nullable(),
  sourceIds: z.array(z.string()),
  storyIds: z.array(z.string()),
  attribution: z.string(),
  confidence: z.number().min(0).max(1),
});

export const SyndicationGraphSchema = z.object({
  version: z.string(),
  edges: z.array(SyndicationGraphEdgeSchema),
  agencyOutlets: z.record(z.string(), z.array(z.string())),
  provenance: z.object({ version: z.string(), rule: z.string() }),
});
export type SyndicationGraph = z.infer<typeof SyndicationGraphSchema>;

/** Visual-potential + format-fit/structure mapping scores on every headline (PRJ-5762/5763/5765/5766/5767/5769). */
export const VisualPotentialSchema = z.object({
  version: z.string(),
  score: z.number().min(0).max(100),
  band: z.enum(["low", "medium", "high"]),
  dimensions: z.object({
    sceneClarity: z.number().min(0).max(100),
    characterClarity: z.number().min(0).max(100),
    propClarity: z.number().min(0).max(100),
    imageability: z.number().min(0).max(100),
    originalAssetReadiness: z.number().min(0).max(100),
  }),
  structures: z.array(z.object({ structure: z.enum(["list", "quote", "versus", "timeline", "explainer"]), mappedFormat: z.string(), matchedTerms: z.array(z.string()) })),
  mappedFormats: z.array(
    z.object({
      structure: z.enum(["list", "quote", "versus", "timeline", "explainer"]),
      formatId: z.string(),
      assetPolicy: z.string(),
      viableOriginalAsset: z.boolean(),
    }),
  ),
  topFormat: z.string(),
  topFormatScore: z.number(),
  viableOriginalAssetFormats: z.array(z.string()),
  metaphors: z.array(
    z.object({
      term: z.string(),
      kind: z.enum(["metaphor", "visual_gag", "literal_scene"]),
      field: z.enum(["headline", "excerpt"]),
      start: z.number().int().min(0),
      end: z.number().int().min(0),
    }),
  ),
  props: z.array(z.string()),
  characters: z.array(z.string()),
  evidence: z.array(
    z.object({
      term: z.string(),
      dimension: z.enum(["scene", "character", "prop", "metaphor", "gag", "literal_scene"]),
      field: z.enum(["headline", "excerpt"]),
      start: z.number().int().min(0),
      end: z.number().int().min(0),
    }),
  ),
  rubric: z.object({ version: z.string(), dimensions: z.array(z.string()), note: z.string() }),
  provenance: z.object({ version: z.string(), rule: z.string(), computedAt: z.string().datetime() }),
});

export const StorySchema = z.object({
  id: z.string().regex(/^st_[a-z0-9]+$/),
  sourceId: z.string().min(1),
  feedId: z.string().min(1),
  title: z.string().min(1).max(500),
  excerpt: z.string().max(280).nullable().optional(),
  url: z.string().url(),
  canonicalUrl: z.string().url(),
  guid: z.string().nullable().optional(),
  /** Stable cross-feed deduplication keys (PRJ-5590): hashed source+guid, canonical URL and title+date. */
  dedupeKeys: z
    .object({
      guid: z.string().nullable(),
      url: z.string(),
      titleDate: z.string(),
    })
    .optional(),
  author: z.string().nullable().optional(),
  publishedAt: z.string().datetime().nullable().optional(),
  fetchedAt: z.string().datetime(),
  updatedAt: z.string().datetime().nullable().optional(),
  language: z.string().regex(/^[a-z]{2}(-[A-Za-z0-9]+)*$/),
  topics: z.array(z.string()),
  entities: z
    .array(
      z.object({
        name: z.string(),
        type: z.enum(["person", "org", "place", "other"]),
        confidence: z.number().min(0).max(1).optional(),
        mentions: z
          .array(
            z.object({
              field: z.enum(["headline", "excerpt"]),
              start: z.number().int().min(0),
              end: z.number().int().min(0),
              text: z.string(),
            }),
          )
          .optional(),
      }),
    )
    .optional(),
  /** Multi-label topic classification with per-label confidence + matched terms (PRJ-5687). */
  topicLabels: z
    .object({
      version: z.string(),
      labels: z.array(
        z.object({
          topic: z.string(),
          score: z.number(),
          confidence: z.number().min(0).max(1),
          matchedTerms: z.array(z.string()).optional(),
          subtopics: z.array(z.string()).optional(),
        }),
      ),
    })
    .optional(),
  /** Headline vs excerpt sentiment divergence (PRJ-5680). */
  sentiment: z
    .object({
      version: z.string(),
      headline: z.object({ score: z.number().min(-100).max(100), intensity: z.number().min(0).max(100), label: z.enum(["positive", "neutral", "negative"]) }),
      body: z.object({ score: z.number().min(-100).max(100), intensity: z.number().min(0).max(100), label: z.enum(["positive", "neutral", "negative"]) }),
      divergence: z.number().min(0).max(100),
      direction: z.enum(["headline_more_negative", "headline_more_positive", "aligned", "unknown"]),
      flagged: z.boolean(),
      confidence: z.number().min(0).max(1),
      caveat: z.string(),
    })
    .optional(),
  rights: RightsSchema,
  contentHash: z.string().regex(/^[a-f0-9]{64}$/),
  simhash: z.string().regex(/^[a-f0-9]{16}$/),
  clusterId: z.string().regex(/^cl_[a-z0-9]+$/).nullable().optional(),
  duplicateOf: z.string().regex(/^st_[a-z0-9]+$/).nullable().optional(),
  lifecycle: z.enum(LIFECYCLES),
  scores: ScoreObjectSchema.optional(),
  explanation: z.array(z.string()).optional(),
  /** First time BiasLens ingested this story (PRJ-5623). */
  firstSeenAt: z.string().datetime().optional(),
  /** Latest time BiasLens saw/updated this story (PRJ-5623). */
  lastSeenAt: z.string().datetime().optional(),
  /** Per-article language detection confidence/flags (PRJ-5694). */
  languageConfidence: z.number().min(0).max(1).optional(),
  languageLowConfidence: z.boolean().optional(),
  languageMethod: z.enum(["declared", "heuristic", "mixed", "fallback"]).optional(),
  /** Provenance flags: earliest credible publish time, republication and clock-skew sanity (PRJ-5623). */
  provenance: z
    .object({
      version: z.string(),
      rule: z.string(),
      earliestCrediblePublishedAt: z.string().datetime().nullable(),
      republicationSuspected: z.boolean(),
      republicationReason: z.string().nullable(),
      clockSkewSuspected: z.boolean(),
      /** Fingerprint and upload date of the feed's picture, read from its address. Never the picture or the address (PRJ-5665). */
      picture: z.object({ version: z.string(), fingerprint: z.string(), uploadedAt: z.string().nullable(), datedBy: z.enum(["file_id", "file_name", "address_day", "address_month"]).nullable() }).optional(),
    })
    .optional(),
  /** Publisher country vs story location (PRJ-5596). */
  geo: z
    .object({
      publisherCountry: z.string(),
      publisherRegion: z.string(),
      storyCountry: z.string().nullable(),
      storyLocation: z.string().nullable(),
      confidence: z.number().min(0).max(1),
      method: z.enum(["explicit_place", "unknown"]),
      evidence: z.array(z.object({ term: z.string(), country: z.string(), where: z.string() })).optional(),
    })
    .optional(),
  /** Original-language provenance + quote-with-care flag for translated content (PRJ-5697). */
  translation: z
    .object({
      originalHeadline: z.string(),
      originalLanguage: z.string(),
      targetLanguage: z.string(),
      translated: z.boolean(),
      translationStatus: z.enum(["not_translated", "original_preserved", "translated"]),
      modelVersion: z.string(),
      method: z.string(),
      quoteWithCare: z.boolean(),
      quoteVerification: z.enum(["verbatim_source_language", "unverified_translation"]),
    })
    .optional(),
  /** UK relevance score with evidence on every headline (PRJ-5795). */
  ukRelevance: z
    .object({
      version: z.string(),
      score: z.number().min(0).max(100),
      band: z.enum(["high", "medium", "low", "none"]),
      evidence: z.array(z.object({ group: z.string(), term: z.string(), weight: z.number(), axis: z.string().optional() })),
      coverage: z.array(z.string()),
    })
    .optional(),
  /** Satire/parody classification: source registry + article classifier (PRJ-5674). */
  satire: z
    .object({
      version: z.string(),
      isSatire: z.boolean(),
      borderline: z.boolean(),
      kind: z.enum(["source_registry", "article_classifier", "none"]),
      confidence: z.number().min(0).max(1),
      label: z.string().nullable(),
      labelText: z.string().nullable(),
      evidence: z.array(z.string()),
      provenance: z.object({ version: z.string(), rule: z.string() }),
    })
    .optional(),
  /** Syndication / wire-copy detection & attribution (PRJ-5619). */
  syndication: z
    .object({
      version: z.string(),
      originAgency: z.string().nullable(),
      wireCopy: z.boolean(),
      credits: z.array(z.string()),
      confidence: z.number().min(0).max(1),
      provenance: z.object({ version: z.string(), rule: z.string() }),
    })
    .optional(),
  /** UK calendar hooks (bank holidays, exams, football, weather, transport) (PRJ-5796). */
  ukCalendarHooks: UkCalendarHooksSchema.optional(),
  /** Relatability personas + absurdity/relatability subscales with evidence spans (PRJ-5758). */
  personas: RelatablePersonasSchema.optional(),
  /** Active editorial label overrides applied to this story (PRJ-5720). */
  appliedOverrides: z.array(AppliedOverrideSchema).optional(),
  /** Normalised numeric claims + vague quantifiers (PRJ-5653). */
  numericClaims: NumericClaimsSchema.optional(),
  /** Fandom relevance: community size/cadence, deep-cut vs surface, spoiler/canon flags (PRJ-5802). */
  fandom: FandomRelevanceSchema.optional(),
  /** Corpus novelty score with per-category half-life decay + resurfacing (PRJ-5778). */
  novelty: NoveltySchema.optional(),
  /** Publisher owner resolved from the dated ownership graph with provenance (PRJ-5707). */
  ownership: OwnershipSchema.optional(),
  /** Visual potential + structure/format-fit scores on every headline (PRJ-5762..5769). */
  visual: VisualPotentialSchema.optional(),
  /** Content-addressed SHA-256 of the raw feed payload this article was parsed from (PRJ-6089). */
  rawHash: z.string().regex(/^[a-f0-9]{64}$/).nullable().optional(),
});
export type Story = z.infer<typeof StorySchema>;

export const ClusterBulletSchema = z.object({
  id: z.enum(["what_happened", "why_it_matters", "what_next"]),
  label: z.string(),
  text: z.string().min(1).max(600),
  citations: z
    .array(
      z.object({
        storyId: z.string(),
        sourceId: z.string(),
        sourceName: z.string().optional(),
        url: z.string(),
        field: z.enum(["headline", "excerpt"]),
        quote: z.string().min(1).max(280),
      }),
    )
    .min(1),
  version: z.string(),
});
export type ClusterBullet = z.infer<typeof ClusterBulletSchema>;

export const SummaryVariantsSchema = z.object({
  version: z.string(),
  suggestionsOnly: z.literal(true),
  hook: z.string().max(400),
  context: z.string().max(600),
  safeAngle: z.string().max(600),
  riskNotes: z.array(z.string()),
  provenance: z.object({
    version: z.string(),
    rule: z.string(),
    computedAt: z.string().datetime(),
    inputs: z.array(z.string()).optional(),
  }),
});
export type SummaryVariants = z.infer<typeof SummaryVariantsSchema>;

export const StoryClusterSchema = z.object({
  id: z.string().regex(/^cl_[a-z0-9]+$/),
  representativeHeadline: z.string().min(1).max(500),
  representativeArticleId: z.string().regex(/^st_[a-z0-9]+$/),
  articleIds: z.array(z.string().regex(/^st_[a-z0-9]+$/)).min(1),
  sourceIds: z.array(z.string()).min(1),
  firstSeenAt: z.string().datetime(),
  lastSeenAt: z.string().datetime(),
  topics: z.array(z.string()),
  bias: z.object({
    median: z.number().min(-100).max(100),
    min: z.number().min(-100).max(100),
    max: z.number().min(-100).max(100),
    spread: z.number().min(0).max(100),
    bySource: z.record(z.string(), z.number()),
  }),
  scores: z.object({
    virality: z.number().min(0).max(100),
    memeability: z.number().min(0).max(100),
    freshness: z.number().min(0).max(100),
    risk: z.number().min(0).max(100),
    diversity: z.number().min(0).max(100),
    /** Source authority score combining trust tier + source role weights (PRJ-5790). */
    authority: z.number().min(0).max(100).optional(),
  }).optional(),
  /** Roles for member sources (primary/wire/aggregator/outlet/satire) (PRJ-5790). */
  sourceRoles: z
    .array(
      z.object({
        sourceId: z.string(),
        role: z.enum(["primary", "wire", "aggregator", "outlet", "satire"]),
        roleName: z.string().optional(),
        weight: z.number(),
        matched: z.string().nullable().optional(),
      }),
    )
    .optional(),
  /** Syndication/wire groups across duplicate stories; each group counts once for corroboration (PRJ-5619). */
  syndicationGroups: z
    .array(
      z.object({
        groupId: z.string(),
        originAgency: z.string().nullable(),
        memberStoryIds: z.array(z.string()),
        memberSourceIds: z.array(z.string()),
        attribution: z.string(),
        confidence: z.number().min(0).max(1),
      }),
    )
    .optional(),
  corroborationCredits: z.number().int().min(0).optional(),
  lifecycle: z.enum(CLUSTER_LIFECYCLES),
  confidence: z.number().min(0).max(1),
  summary: z.string(),
  /** When the derived status was reached (PRJ-5703). */
  statusSince: z.string().datetime().optional(),
  /** Derivation signals explaining the developing-story status (PRJ-5703). */
  statusSignals: z
    .object({
      burstScore: z.number().min(0).max(100),
      updateCadencePerHour: z.number().min(0),
      resolutionSignal: z.boolean(),
      derivedFrom: z.string(),
    })
    .optional(),
  /** How the group was formed. `weakest` is the story that fits least; a low `fit` is worth a check (PRJ-6079). */
  grouping: z
    .object({
      version: z.string(),
      cohesion: z.number().min(0).max(1).nullable(),
      weakest: z.object({ storyId: z.string(), fit: z.number().min(0).max(1) }).nullable(),
      /** Groups with similar wording that this one was not joined to, and the rule that stopped it (PRJ-5632). */
      keptApart: z
        .array(z.object({ clusterId: z.string(), storyId: z.string(), rule: z.enum(["storm_name", "age", "date", "name_swap"]), ours: z.array(z.string()), theirs: z.array(z.string()) }))
        .optional(),
    })
    .optional(),
  /** Summary provenance + staleness tracking (PRJ-5649). */
  summaryAsOf: z.string().datetime().optional(),
  summaryVersion: z.string().optional(),
  summaryMaterialHash: z.string().optional(),
  summaryStale: z.boolean().optional(),
  summaryStaleSince: z.string().datetime().nullable().optional(),
  /** Extracted keyphrases for the cluster (PRJ-5691). */
  keyphrases: z.array(z.object({ term: z.string(), score: z.number(), count: z.number().int().min(1) })).optional(),
  /** Cluster-level topic aggregation from member multi-label classifications (PRJ-5687). */
  topicCounts: z.array(z.object({ topic: z.string(), count: z.number().int().min(1) })).optional(),
  /** Grounded what-happened / why-it-matters / what-next bullets (PRJ-5644). */
  bullets: z.array(ClusterBulletSchema).optional(),
  bulletsAsOf: z.string().datetime().optional(),
  bulletsVersion: z.string().optional(),
  bulletsMaterialHash: z.string().optional(),
  bulletsStale: z.boolean().optional(),
  bulletsStaleSince: z.string().datetime().nullable().optional(),
  /** Grounded summary variants for meme agents (PRJ-5647). */
  summaryVariants: SummaryVariantsSchema.optional(),
  /** Independent corroboration origins (ownership graph + syndication groups + copy detection) (PRJ-5664). */
  corroboration: CorroborationSchema.optional(),
  /** Syndication relationships (wire agency -> member outlets) for the cluster (PRJ-5707). */
  syndicationGraph: SyndicationGraphSchema.optional(),
  /** New-angle vs rehashed classification for the cluster vs recent coverage (PRJ-5779). */
  angleNovelty: AngleNoveltySchema.optional(),
  /** Satire/parody classification for the story (PRJ-5674). */
  satire: z
    .object({
      version: z.string(),
      isSatire: z.boolean(),
      borderline: z.boolean(),
      kind: z.enum(["source_registry", "article_classifier", "none"]),
      confidence: z.number().min(0).max(1),
      label: z.string().nullable(),
      labelText: z.string().nullable(),
      evidence: z.array(z.string()),
      provenance: z.object({ version: z.string(), rule: z.string() }),
    })
    .optional(),
});
export type StoryCluster = z.infer<typeof StoryClusterSchema>;

export const PublisherSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  homepage: z.string().url(),
  ownership: z.string(),
  ownershipType: z.string(),
  region: z.string(),
  language: z.string(),
  verticals: z.array(z.string()),
  trustTier: z.number().int().min(1).max(5),
  attributionText: z.string(),
  notes: z.string().optional(),
});
export type Publisher = z.infer<typeof PublisherSchema>;

export const FeedSchema = z.object({
  id: z.string().min(1),
  sourceId: z.string().min(1),
  kind: z.enum(FEED_KINDS),
  url: z.string().url(),
  enabled: z.boolean(),
  requiresKey: z.boolean().optional(),
  keyEnv: z.string().optional(),
  cadenceMinutes: z.number().int().min(1),
  priority: z.number().int().min(1).max(5),
  licenceStatus: z.enum(LICENCE_STATUSES),
  paywall: z.boolean(),
  excerptLimit: z.number().int().min(0).max(280),
  imageRights: z.enum(IMAGE_RIGHTS),
  attributionText: z.string(),
  tosUrl: z.string().url().optional(),
  tosCheckedAt: z.string().optional(),
  licenceCheckedAt: z.string().optional(),
  licenceExpiresAt: z.string().datetime().optional(),
  robotsStatus: z.string(),
  region: z.string(),
  language: z.string(),
  query: z.string().optional(),
  notes: z.string().optional(),
});
export type Feed = z.infer<typeof FeedSchema>;

export const SourceRegistrySchema = z.object({
  schemaVersion: z.number().int(),
  updatedAt: z.string().datetime(),
  publishers: z.array(PublisherSchema),
  feeds: z.array(FeedSchema),
});
export type SourceRegistry = z.infer<typeof SourceRegistrySchema>;

export const RegistrySchema = SourceRegistrySchema;

/** Image metadata extracted from feed/API payloads; never bytes or publisher images (PRJ-5597). */
export const FeedImageSchema = z.object({
  url: z.string().url(),
  source: z.enum(["media_content", "media_thumbnail", "enclosure", "image_tag", "json_feed_image", "guardian_thumbnail"]),
  altText: z.string().max(300).nullable().optional(),
  /** Rights flag inherited from the feed registry (default none for publisher images). */
  rights: z.enum(IMAGE_RIGHTS).optional(),
  /** True only when the feed registry explicitly records licensed/owned/CC0 image rights; publisher images default false. */
  usableInMemes: z.boolean().optional(),
});
export type FeedImage = z.infer<typeof FeedImageSchema>;

export const FeedItemSchema = z.object({
  title: z.string(),
  url: z.string(),
  excerpt: z.string().nullable().optional(),
  publishedAt: z.string().nullable().optional(),
  updatedAt: z.string().nullable().optional(),
  guid: z.string().nullable().optional(),
  author: z.string().nullable().optional(),
  categories: z.array(z.string()).optional(),
  language: z.string().optional(),
  /** Extracted image metadata + rights flag (metadata only; publisher image bytes are never fetched/stored) (PRJ-5597). */
  image: FeedImageSchema.optional(),
  /** Content hash of the raw archived payload this item came from (PRJ-6089). */
  rawHash: z.string().regex(/^[a-f0-9]{64}$/).nullable().optional(),
});
export type FeedItem = z.infer<typeof FeedItemSchema>;

/** Immutable caption version history entry (PRJ-5886). */
export const CaptionVersionSchema = z.object({
  version: z.number().int().min(1),
  text: z.string().min(1).max(2200),
  at: z.string().datetime(),
  actor: z.string(),
  source: z.enum(["handoff_draft", "variant_selection", "edit_back"]),
  variantId: z.string().max(120).nullable().optional(),
  style: z.string().max(60).nullable().optional(),
  note: z.string().max(300).nullable().optional(),
});
export type CaptionVersion = z.infer<typeof CaptionVersionSchema>;

/** Original headline vs generated neutral/opposite-lean rewrites with traceable loaded words (PRJ-5882). */
export const HeadlineRemixSchema = z.object({
  version: z.string(),
  generated: z.literal(true),
  label: z.literal("generated_headline_remix"),
  labelText: z.string(),
  original: z.object({ sourceName: z.string(), headline: z.string(), url: z.string().url().nullable() }),
  neutralRewrite: z.object({
    generated: z.literal(true),
    label: z.literal("generated"),
    labelText: z.string(),
    text: z.string(),
    notes: z.array(z.string()),
  }),
  oppositeLeanRewrite: z.object({
    generated: z.literal(true),
    label: z.literal("generated"),
    labelText: z.string(),
    direction: z.enum(["left", "right"]),
    text: z.string(),
    notes: z.array(z.string()),
  }),
  loadedWords: z.array(
    z.object({
      term: z.string(),
      category: z.enum(["loaded", "left_cue", "right_cue", "establishment_cue"]),
      weight: z.number(),
      trace: z.object({
        field: z.literal("headline"),
        start: z.number().int().min(0),
        end: z.number().int().min(0),
        matchedText: z.string(),
        context: z.string(),
      }),
      neutralReplacement: z.string().nullable(),
      oppositeReplacement: z.string().nullable(),
    }),
  ),
  disclaimer: z.string(),
  captionSafety: z.string(),
  provenance: z.object({ version: z.string(), method: z.literal("deterministic_lexicon_templates"), computedAt: z.string().datetime() }),
});

/** Long-description generator output: hook, lore, receipts, hashtags (PRJ-5890). */
export const LongDescriptionSchema = z.object({
  version: z.string(),
  generated: z.literal(true),
  label: z.literal("generated_long_description"),
  sections: z.object({
    hook: z.string(),
    lore: z.string(),
    receipts: z.string(),
    hashtags: z.string(),
  }),
  sourceLinks: z.array(z.object({ label: z.string(), url: z.string().url() })),
  hashtags: z.array(z.string()),
  inputsUsed: z.array(z.string()),
  captionSafetyNote: z.string(),
  provenance: z.object({ version: z.string(), spec: z.string(), computedAt: z.string().datetime() }),
});

export const ClaimSchema = z.object({
  claimId: z.string().regex(/^clm_[a-z0-9]+$/),
  storyId: z.string(),
  clusterId: z.string().nullable(),
  agent: z.string(),
  intent: z.enum(["meme", "research", "other"]),
  status: z.enum(CLAIM_STATUSES),
  createdAt: z.string().datetime(),
  expiresAt: z.string().datetime(),
  releasedAt: z.string().datetime().nullable().optional(),
  idempotencyKey: z.string().nullable().optional(),
  /** Set once when the claim passes 75% of its TTL and a rescue nudge is delivered (PRJ-5875). */
  nudgedAt: z.string().datetime().nullable().optional(),
  /** Last heartbeat timestamp; heartbeats after nudgedAt prevent early grace release (PRJ-5875). */
  lastHeartbeatAt: z.string().datetime().nullable().optional(),
  /** Optional scheduled-post target slot (UTC ISO; Europe/London intent parsed at claim time, PRJ-5887). */
  targetSlot: z.string().datetime().nullable().optional(),
  /** Internal identity snapshot of the claiming agent (returned only to owner/admin, never other agents, PRJ-5867). */
  agentProfile: AgentProfileSchema.nullable().optional(),
  /** X-Request-Id of the API/MCP call that created this claim, for end-to-end tracing (PRJ-5856). */
  requestId: z.string().nullable().optional(),
  /** Final caption synced from handoff edit-back (PRJ-5886). */
  caption: z.string().max(2200).nullable().optional(),
  captionVersion: z.number().int().min(0).nullable().optional(),
  captionUpdatedAt: z.string().datetime().nullable().optional(),
});
export type Claim = z.infer<typeof ClaimSchema>;

export const FeedbackSchema = z.object({
  feedbackId: z.string(),
  storyId: z.string(),
  claimId: z.string().nullable().optional(),
  agent: z.string(),
  reasonCode: z.enum(FEEDBACK_REASONS),
  outcome: z.enum(FEEDBACK_OUTCOMES).optional(),
  postedUrl: z.string().url().nullable().optional(),
  note: z.string().max(1000).nullable().optional(),
  /** Brief angle quality feedback (PRJ-5902): which angle was used or rejected, why, and brief version. */
  angleId: z.string().nullable().optional(),
  angleOutcome: z.enum(["used", "rejected"]).nullable().optional(),
  rejectionReason: z.string().max(200).nullable().optional(),
  briefVersion: z.string().max(40).nullable().optional(),
  /** Caption A/B variant selection feedback (PRJ-5897). */
  captionVariantId: z.string().max(120).nullable().optional(),
  captionStyle: z.string().max(60).nullable().optional(),
  createdAt: z.string().datetime(),
});
export type Feedback = z.infer<typeof FeedbackSchema>;

export const MemeBriefSchema = z.object({
  contractVersion: z.literal(CONTRACT_VERSION),
  briefId: z.string().regex(/^br_[a-z0-9]+$/),
  storyId: z.string(),
  clusterId: z.string(),
  generatedAt: z.string().datetime(),
  expiresAt: z.string().datetime(),
  headline: z.string(),
  source: z.object({
    sourceId: z.string(),
    name: z.string(),
    url: z.string().url(),
    attributionLine: z.string(),
  }),
  excerpt: z.string().max(280).nullable().optional(),
  framing: z.object({
    bias: z.number().min(-100).max(100),
    confidence: z.number().min(0).max(1),
    spread: z.number().min(0).max(100),
    otherHeadlines: z.array(z.object({ sourceName: z.string(), headline: z.string(), url: z.string().url() })),
  }),
  scores: z.object({
    virality: z.number().min(0).max(100),
    memeability: z.number().min(0).max(100),
    freshness: z.number().min(0).max(100),
    risk: z.number().min(0).max(100),
  }),
  angles: z.array(z.object({
    id: z.string(),
    label: z.string(),
    description: z.string(),
    safety: z.enum(["safe", "caution", "satire"]),
  })).min(1),
  facts: z.array(z.object({
    text: z.string(),
    citation: z.object({
      sourceId: z.string(),
      url: z.string().url(),
      field: z.enum(["headline", "excerpt"]),
    }),
  })).min(1),
  captionDrafts: z.array(z.object({
    /** Stable A/B variant id for selection and feedback joins (PRJ-5897). */
    variantId: z.string().optional(),
    text: z.string().max(2200),
    style: z.string(),
    passesGuardrails: z.boolean(),
  })),
  /** Hook-first caption templates per suggested format, pre-filled from brief data (PRJ-5895). */
  hookTemplates: z.array(z.object({
    format: z.string(),
    label: z.string(),
    text: z.string().max(2200),
    slots: z.array(z.string()),
    passesGuardrails: z.boolean(),
  })).optional(),
  /** Optional scheduled-post target slot carried into the handoff draft payload (PRJ-5887). */
  targetSlot: z.string().datetime().nullable().optional(),
  /** Derived developing-story status at brief time (PRJ-5703). */
  clusterStatus: z
    .object({
      status: z.enum(CLUSTER_LIFECYCLES),
      statusSince: z.string().datetime().nullable(),
      resolutionSignal: z.boolean().optional(),
    })
    .optional(),
  /** Cluster summary provenance/staleness at brief time; stale summaries are withheld (PRJ-5649). */
  summaryStatus: z
    .object({
      stale: z.boolean(),
      summaryAsOf: z.string().datetime().nullable(),
      summaryVersion: z.string(),
      fallback: z.enum(["headline_only"]).nullable(),
      staleSince: z.string().datetime().nullable().optional(),
      summary: z.string().nullable(),
    })
    .optional(),
  /** Original-language provenance + quote-with-care flag for translated quotes (PRJ-5697). */
  translation: z
    .object({
      originalHeadline: z.string(),
      originalLanguage: z.string(),
      targetLanguage: z.string(),
      translated: z.boolean(),
      translationStatus: z.enum(["not_translated", "original_preserved", "translated"]),
      modelVersion: z.string(),
      method: z.string(),
      quoteWithCare: z.boolean(),
      quoteVerification: z.enum(["verbatim_source_language", "unverified_translation"]),
    })
    .optional(),
  /** UK relevance score with evidence (PRJ-5795). */
  ukRelevance: z
    .object({
      version: z.string(),
      score: z.number().min(0).max(100),
      band: z.enum(["high", "medium", "low", "none"]),
      evidence: z.array(z.object({ group: z.string(), term: z.string(), weight: z.number(), axis: z.string().optional() })),
      coverage: z.array(z.string()),
    })
    .optional(),
  /** Cluster keyphrases copied into the bundle for agents (PRJ-5691). */
  keyphrases: z.array(z.object({ term: z.string(), score: z.number(), count: z.number().int().min(1) })).optional(),
  /** Named entities extracted from headline/excerpt with types + confidence (PRJ-5688). */
  entities: z
    .array(
      z.object({
        name: z.string(),
        type: z.enum(["person", "org", "place", "other"]),
        confidence: z.number().min(0).max(1).optional(),
        mentions: z
          .array(
            z.object({
              field: z.enum(["headline", "excerpt"]),
              start: z.number().int().min(0),
              end: z.number().int().min(0),
              text: z.string(),
            }),
          )
          .optional(),
      }),
    )
    .optional(),
  /** Multi-label topic classification for the bundle (PRJ-5687). */
  topicLabels: z
    .object({
      version: z.string(),
      labels: z.array(
        z.object({
          topic: z.string(),
          score: z.number(),
          confidence: z.number().min(0).max(1),
          matchedTerms: z.array(z.string()).optional(),
          subtopics: z.array(z.string()).optional(),
        }),
      ),
    })
    .optional(),
  /** Headline vs body/excerpt sentiment divergence (PRJ-5680). */
  sentiment: z
    .object({
      version: z.string(),
      headline: z.object({ score: z.number().min(-100).max(100), intensity: z.number().min(0).max(100), label: z.enum(["positive", "neutral", "negative"]) }),
      body: z.object({ score: z.number().min(-100).max(100), intensity: z.number().min(0).max(100), label: z.enum(["positive", "neutral", "negative"]) }),
      divergence: z.number().min(0).max(100),
      direction: z.enum(["headline_more_negative", "headline_more_positive", "aligned", "unknown"]),
      flagged: z.boolean(),
      confidence: z.number().min(0).max(1),
      caveat: z.string(),
    })
    .optional(),
  /** Cluster topic counts aggregated from member multi-label classifications (PRJ-5687). */
  topicCounts: z.array(z.object({ topic: z.string(), count: z.number().int().min(1) })).optional(),
  /** Separate topic/framing/establishment lean axes + calibrated neutral midpoint (PRJ-5737/5740/5743). */
  leanAxes: LeanAxesSchema.optional(),
  /** Grounded what-happened / why-it-matters / what-next bullets (PRJ-5644). */
  bullets: z.array(ClusterBulletSchema).optional(),
  /** Grounded summary variants for meme agents: hook, context, safe angle (PRJ-5647). */
  summaryVariants: SummaryVariantsSchema.optional(),
  /** Satire/parody classification for the story (PRJ-5674). */
  satire: z
    .object({
      version: z.string(),
      isSatire: z.boolean(),
      borderline: z.boolean(),
      kind: z.enum(["source_registry", "article_classifier", "none"]),
      confidence: z.number().min(0).max(1),
      label: z.string().nullable(),
      labelText: z.string().nullable(),
      evidence: z.array(z.string()),
      provenance: z.object({ version: z.string(), rule: z.string() }),
    })
    .optional(),
  /** Corroboration credits after collapsing syndication groups (PRJ-5619). */
  corroborationCredits: z.number().int().min(0).optional(),
  /** UK calendar hooks (PRJ-5796). */
  ukCalendarHooks: UkCalendarHooksSchema.optional(),
  /** Relatability personas + absurdity/relatability subscales (PRJ-5758). */
  personas: RelatablePersonasSchema.optional(),
  /** Confidence intervals for the bundle scores (PRJ-5733). */
  uncertainty: UncertaintySchema.optional(),
  /** Normalised numeric claims + cross-source conflicts (PRJ-5653). */
  numericClaims: NumericClaimsSchema.optional(),
  numericConflicts: NumericConflictSchema.optional(),
  /** Claim check-worthiness (PRJ-5655). */
  checkWorthiness: CheckWorthinessSchema.optional(),
  /** Independent corroboration origins (PRJ-5664). */
  corroboration: CorroborationSchema.optional(),
  /** Fandom relevance, corpus novelty, angle novelty and controversy direction (PRJ-5802/5778/5779/5771). */
  fandom: FandomRelevanceSchema.optional(),
  novelty: NoveltySchema.optional(),
  angleNovelty: AngleNoveltySchema.optional(),
  controversy: ControversySchema.optional(),
  /** Active editorial label overrides applied to this bundle (PRJ-5720). */
  appliedOverrides: z.array(AppliedOverrideSchema).optional(),
  /** Misinformation/uncertainty labels explained from actually fired signals (PRJ-5678). */
  labels: z
    .array(
      z.object({
        id: z.string(),
        label: z.string(),
        explanation: z.string(),
        severity: z.enum(["info", "caution", "warning"]),
        citedSignals: z.array(z.object({ type: z.string(), value: z.number().optional(), evidence: z.string().optional() })),
        links: z.array(z.object({ label: z.string(), url: z.string() })),
        labelVersion: z.string(),
      }),
    )
    .optional(),
  suggestedFormats: z.array(z.string()),
  /** Scored format-fit ranking from the meme format catalogue (PRJ-5881); additive optional field. */
  formatFit: z
    .array(
      z.object({
        formatId: z.string(),
        name: z.string(),
        score: z.number().min(0).max(100),
        reasons: z.array(z.string()),
        assetPolicy: z.string(),
      }),
    )
    .optional(),
  /** Hashtag/keyword discoverability strategy (PRJ-5894); additive optional field. */
  discoverability: z
    .object({
      version: z.string(),
      cap: z.number().int().min(1).max(10),
      hashtags: z.array(z.object({ tag: z.string(), score: z.number(), volume: z.number(), reasons: z.array(z.string()) })),
      keywords: z.array(z.string()),
      bannedRejected: z.array(z.string()),
      note: z.string(),
    })
    .optional(),
  /** Original vs generated neutral/opposite-lean headline rewrites with traceable loaded words (PRJ-5882). */
  headlineRemix: HeadlineRemixSchema.optional(),
  /** Sectioned long-description draft (hook/lore/receipts/hashtags) for @unsolicited.lore.drops (PRJ-5890). */
  longDescription: LongDescriptionSchema.optional(),
  /** Visual-potential/format-fit rubric result for this headline (PRJ-5762..5769). */
  visual: VisualPotentialSchema.optional(),
  risk: z.object({
    level: z.enum(["low", "medium", "high", "blocked"]),
    flags: z.array(z.string()),
    requiresReview: z.boolean(),
    allowRiskyRequired: z.boolean(),
  }),
  rights: z.object({
    headlineUse: z.literal("quote_with_attribution"),
    excerptMaxChars: z.number().int().min(0).max(280),
    imageRights: z.enum(IMAGE_RIGHTS),
    allowedAssetSources: z.array(z.enum(["original", "cc0", "licensed", "owned", "generated"])),
  }),
  /** Cleared images plus CC0/public-domain search links; optional so older briefs stay valid. */
  images: BriefImagesSchema.optional(),
  attributionLine: z.string().min(1),
  sourceCredit: z.string().min(1),
  altText: z.string().min(1),
  provenance: z.object({
    storyId: z.string(),
    clusterId: z.string(),
    briefId: z.string(),
    claimId: z.string().nullable(),
    handoffId: z.string().nullable(),
    rubricVersion: z.string(),
    preset: z.string(),
  }),
  deepLink: z.string().url().optional(),
  captionPolicy: z.string().min(1),
  handoffId: z.string().nullable().optional(),
});
export type MemeBrief = z.infer<typeof MemeBriefSchema>;

export const RankedItemSchema = z.object({
  rank: z.number().int().min(1),
  clusterId: z.string(),
  storyId: z.string(),
  headline: z.string(),
  sourceName: z.string(),
  url: z.string().url(),
  publishedAt: z.string().datetime().nullable(),
  preset: z.enum(PRESET_NAMES),
  composite: z.number(),
  scores: z.object({
    bias: z.number(),
    biasConfidence: z.number(),
    biasSpread: z.number(),
    /** What `bias` rests on: words in the coverage, only our estimate of the outlet, or nothing. With "none", 0 does not mean centre. */
    leanBasis: z.enum(["words", "outlet", "none"]).optional(),
    virality: z.number(),
    memeability: z.number(),
    freshness: z.number(),
    risk: z.number(),
    diversity: z.number(),
  }),
  /** The scores are out of date: scoring failed, or an older rubric was used. Absent when they are current (PRJ-6080). */
  staleScores: z.object({ reason: z.enum(["scorer_failed", "older_rubric"]), since: z.string().datetime() }).optional(),
  explanation: z.string(),
  contributions: z.array(z.object({
    factor: z.string(),
    raw: z.number(),
    normalised: z.number(),
    weight: z.number(),
    contribution: z.number(),
  })),
  riskAdjustment: z.object({
    included: z.boolean(),
    multiplier: z.number(),
    reason: z.string().optional(),
  }),
  computedAt: z.string().datetime(),
  presetVersion: z.string(),
  weights: z.record(z.string(), z.number()),
  /** Propagated composite confidence interval + rank range (PRJ-5733). */
  uncertainty: z
    .object({
      version: z.string(),
      composite: IntervalSchema,
      rankLow: z.number().int().min(1),
      rankHigh: z.number().int().min(1),
    })
    .optional(),
  memberCount: z.number().int(),
  lifecycle: z.enum(CLUSTER_LIFECYCLES),
  topics: z.array(z.string()),
});
export type RankedItem = z.infer<typeof RankedItemSchema>;

export const ErrorProblemSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  detail: z.string(),
  code: z.string(),
  hint: z.string().optional(),
  retryable: z.boolean().optional(),
});

export const SCORE_LABELS = {
  bias: "Lean estimate",
  biasSpread: "Framing spread",
  virality: "Buzz",
  memeability: "Meme potential",
  freshness: "Freshness",
  risk: "Risk flags",
} as const;
