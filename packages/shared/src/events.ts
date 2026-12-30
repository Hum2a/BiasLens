import { z } from "zod";
import { SearchQuerySchema } from "./api";

/** Versioned event catalogue (PRJ-5908). Additive-only within major version 1. */
export const EVENT_VERSION = "1";
export const EVENT_TYPES = [
  "story.matched",
  "claim.expiring",
  "meme.completed",
  "post.published",
  "task.updated",
  "meme.spike",
  "report.urgent",
  "subscription.test",
  "subscription.digest",
  "webhook.verification",
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export const SUBSCRIPTION_MODES = ["realtime", "hourly", "daily"] as const;
export type SubscriptionMode = (typeof SUBSCRIPTION_MODES)[number];

const envelope = {
  id: z.string().regex(/^evt_[a-z0-9]+$/),
  version: z.literal(EVENT_VERSION),
  createdAt: z.string().datetime(),
  agent: z.string().nullable(),
  subscriptionId: z.string().nullable(),
};

export const StoryScoresBriefSchema = z.object({
  memeability: z.number().min(0).max(100),
  risk: z.number().min(0).max(100),
  virality: z.number().min(0).max(100),
  freshness: z.number().min(0).max(100),
  bias: z.number().min(-100).max(100),
});

export const StoryMatchedEventSchema = z.object({
  ...envelope,
  type: z.literal("story.matched"),
  data: z.object({
    subscriptionId: z.string(),
    clusterId: z.string(),
    storyId: z.string(),
    headline: z.string(),
    sourceName: z.string(),
    url: z.string(),
    publishedAt: z.string().nullable(),
    scores: StoryScoresBriefSchema,
    claimStatus: z.enum(["unclaimed", "claimed", "expired", "released", "converted"]),
    reason: z.string().optional(),
    velocity: z.number().min(0).max(100).optional(),
  }),
});

export const ClaimExpiringEventSchema = z.object({
  ...envelope,
  type: z.literal("claim.expiring"),
  data: z.object({
    claimId: z.string(),
    storyId: z.string(),
    clusterId: z.string().nullable(),
    agent: z.string(),
    expiresAt: z.string().datetime(),
    graceUntil: z.string().datetime(),
    nudgeAt: z.string().datetime(),
  }),
});

export const MemeCompletedEventSchema = z.object({
  ...envelope,
  type: z.literal("meme.completed"),
  data: z.object({
    handoffId: z.string(),
    storyId: z.string(),
    clusterId: z.string(),
    claimId: z.string().nullable(),
    preset: z.string().nullable(),
    format: z.string().nullable(),
  }),
});

export const PostPublishedEventSchema = z.object({
  ...envelope,
  type: z.literal("post.published"),
  data: z.object({
    storyId: z.string(),
    claimId: z.string().nullable(),
    postedUrl: z.string().url(),
    feedbackId: z.string(),
  }),
});

/** Sent to an agent when it is given a task, and to whoever gave the task when it changes (PRJ-6004). */
export const TaskUpdatedEventSchema = z.object({
  ...envelope,
  type: z.literal("task.updated"),
  data: z.object({
    taskId: z.string(),
    storyId: z.string(),
    clusterId: z.string(),
    kind: z.enum(["watch", "research", "meme_draft"]),
    status: z.enum(["open", "in_progress", "done", "declined", "cancelled"]),
    assignee: z.string().nullable(),
    resultUrl: z.string().nullable(),
  }),
});

/** Sent to reviewers when memes about a story are made, posted or reported unusually fast (PRJ-6208). */
export const MemeSpikeEventSchema = z.object({
  ...envelope,
  type: z.literal("meme.spike"),
  data: z.object({
    clusterId: z.string(),
    level: z.enum(["warning", "critical"]),
    reasons: z.array(z.string()),
    lastHour: z.object({ made: z.number(), posted: z.number(), reported: z.number() }),
    lastDay: z.object({ made: z.number(), posted: z.number(), reported: z.number() }),
  }),
});

/** Sent to reviewers when a reader says a story is harmful (PRJ-6218). Holds no report id or note: the id is the reader's key. */
export const ReportUrgentEventSchema = z.object({
  ...envelope,
  type: z.literal("report.urgent"),
  data: z.object({ storyId: z.string(), clusterId: z.string(), reason: z.string(), reportedAt: z.string().datetime(), decideBy: z.string().datetime() }),
});

export const SubscriptionTestEventSchema = z.object({
  ...envelope,
  type: z.literal("subscription.test"),
  data: z.object({
    subscriptionId: z.string(),
    message: z.string(),
    deliveryId: z.string(),
  }),
});

export const DigestItemSchema = z.object({
  storyId: z.string(),
  clusterId: z.string(),
  headline: z.string(),
  sourceName: z.string(),
  url: z.string(),
  memeability: z.number().min(0).max(100),
  risk: z.number().min(0).max(100),
  claimStatus: z.enum(["unclaimed", "claimed", "expired", "released", "converted"]),
});

export const SubscriptionDigestEventSchema = z.object({
  ...envelope,
  type: z.literal("subscription.digest"),
  data: z.object({
    subscriptionId: z.string(),
    mode: z.enum(["hourly", "daily", "weekly"]),
    generatedAt: z.string().datetime(),
    items: z.array(DigestItemSchema),
    totalMatched: z.number().int().min(0),
    truncated: z.boolean(),
    /** Weekly operator/agent digest delivered through the existing digest channel (PRJ-5905). */
    weeklyDigest: z
      .object({
        weekStart: z.string(),
        weekEnd: z.string(),
        summary: z.string(),
        empty: z.boolean(),
        digest: z.record(z.string(), z.unknown()),
      })
      .optional(),
  }),
});

export const WebhookVerificationEventSchema = z.object({
  ...envelope,
  type: z.literal("webhook.verification"),
  data: z.object({
    subscriptionId: z.string(),
    token: z.string(),
    challenge: z.string(),
  }),
});

export const EventSchema = z.discriminatedUnion("type", [
  StoryMatchedEventSchema,
  ClaimExpiringEventSchema,
  MemeCompletedEventSchema,
  PostPublishedEventSchema,
  TaskUpdatedEventSchema,
  MemeSpikeEventSchema,
  ReportUrgentEventSchema,
  SubscriptionTestEventSchema,
  SubscriptionDigestEventSchema,
  WebhookVerificationEventSchema,
]);
export type BiasLensEvent = z.infer<typeof EventSchema>;

/** Every emitted event must pass this before storage/delivery (PRJ-5908). */
export function validateEvent(event: unknown): { ok: true; event: BiasLensEvent } | { ok: false; errors: string[] } {
  const r = EventSchema.safeParse(event);
  if (r.success) return { ok: true, event: r.data };
  return { ok: false, errors: r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) };
}

export const SubscriptionFiltersSchema = SearchQuerySchema.pick({
  q: true,
  topic: true,
  sourceId: true,
  minBias: true,
  maxBias: true,
  minMeme: true,
  maxRisk: true,
  lifecycle: true,
}).partial();
export type SubscriptionFilters = z.infer<typeof SubscriptionFiltersSchema>;

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM, 24-hour");
/** Hours in which no breaking alert is sent (PRJ-5441). The window may run past midnight. */
export const QuietHoursSchema = z
  .object({ start: clock, end: clock, timeZone: z.string().max(60).refine(isTimeZone, "Unknown time zone. Use a name such as Europe/London").default("Europe/London") })
  .refine((q) => q.start !== q.end, "start and end must differ");
export type QuietHours = z.infer<typeof QuietHoursSchema>;

function isTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone });
    return true;
  } catch {
    return false;
  }
}

export function inQuietHours(quiet: QuietHours | null | undefined, at: Date): boolean {
  if (!quiet) return false;
  const now = new Intl.DateTimeFormat("en-GB", { timeZone: quiet.timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
  return quiet.start < quiet.end ? now >= quiet.start && now < quiet.end : now >= quiet.start || now < quiet.end;
}

/** An alert held through quiet hours is dropped after this long. */
export const HELD_ALERT_HOURS = 12;

export const BreakingConfigSchema = z.object({
  minMeme: z.number().int().min(0).max(100).default(70),
  minVelocity: z.number().int().min(0).max(100).default(65),
  cooldownMinutes: z.number().int().min(1).max(1440).default(60),
  quietHours: QuietHoursSchema.nullable().optional(),
});
export type BreakingConfig = z.infer<typeof BreakingConfigSchema>;

/** What a request may send. No defaults here, or changing one setting would reset the others. */
const BreakingPatchSchema = z
  .object({ minMeme: z.number().int().min(0).max(100), minVelocity: z.number().int().min(0).max(100), cooldownMinutes: z.number().int().min(1).max(1440), quietHours: QuietHoursSchema.nullable() })
  .partial();

export const CreateSubscriptionRequestSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  url: z.string().url(),
  filters: SubscriptionFiltersSchema.optional(),
  mode: z.enum(SUBSCRIPTION_MODES).optional(),
  digestLimit: z.number().int().min(1).max(20).optional(),
  kind: z.enum(["watch", "breaking"]).optional(),
  breaking: BreakingPatchSchema.optional(),
  enabled: z.boolean().optional(),
});
export type CreateSubscriptionRequest = z.infer<typeof CreateSubscriptionRequestSchema>;

export const UpdateSubscriptionRequestSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  url: z.string().url().optional(),
  filters: SubscriptionFiltersSchema.optional(),
  mode: z.enum(SUBSCRIPTION_MODES).optional(),
  digestLimit: z.number().int().min(1).max(20).optional(),
  kind: z.enum(["watch", "breaking"]).optional(),
  breaking: BreakingPatchSchema.optional(),
  enabled: z.boolean().optional(),
});
export type UpdateSubscriptionRequest = z.infer<typeof UpdateSubscriptionRequestSchema>;

export interface WebhookSubscription {
  subId: string;
  agent: string;
  name: string;
  url: string;
  secret: string;
  filters: SubscriptionFilters;
  mode: SubscriptionMode;
  digestLimit: number;
  kind: "watch" | "breaking";
  breaking: BreakingConfig;
  enabled: boolean;
  verified: boolean;
  verificationToken: string | null;
  /** Buffered matches for hourly/daily digest mode (top-N by memeability at send time). */
  digestBuffer: { at: string; payload: StoryMatchedEventData }[];
  lastDigestAt: string | null;
  lastDeliveryAt: string | null;
  createdAt: string;
  updatedAt: string;
}
export type StoryMatchedEventData = z.infer<typeof StoryMatchedEventSchema>["data"];

export interface WebhookEventRecord {
  eventId: string;
  type: EventType;
  version: string;
  agent: string | null;
  subscriptionId: string | null;
  payload: BiasLensEvent;
  createdAt: string;
  expiresAt: string;
}

export type DeliveryStatus = "pending" | "delivered" | "failed" | "dead_letter";

export interface WebhookDeliveryRecord {
  deliveryId: string;
  subscriptionId: string;
  eventId: string;
  url: string;
  attempt: number;
  maxAttempts: number;
  status: DeliveryStatus;
  responseCode: number | null;
  latencyMs: number | null;
  error: string | null;
  signature: string | null;
  createdAt: string;
  deliveredAt: string | null;
  nextAttemptAt: string | null;
}

/** Public shape of a subscription (never includes secret or verificationToken after creation). */
export function publicSubscription(sub: WebhookSubscription) {
  return {
    subscriptionId: sub.subId,
    name: sub.name,
    url: sub.url,
    filters: sub.filters,
    mode: sub.mode,
    digestLimit: sub.digestLimit,
    kind: sub.kind,
    breaking: sub.breaking,
    enabled: sub.enabled,
    verified: sub.verified,
    pendingDigestItems: sub.digestBuffer.length,
    lastDigestAt: sub.lastDigestAt,
    lastDeliveryAt: sub.lastDeliveryAt,
    createdAt: sub.createdAt,
    updatedAt: sub.updatedAt,
  };
}
