/**
 * Privacy-preserving analytics event taxonomy (PRJ-6206).
 * Minimal allowlisted events/props, consent-gated, no identifiers or political-profile fields,
 * k-anonymity aggregation threshold and 30-day retention.
 */
import { z } from "zod";

export const ANALYTICS_TAXONOMY_VERSION = "privacy-analytics-v1";
export const ANALYTICS_MIN_AGGREGATE_COUNT = 5;
export const ANALYTICS_RETENTION_DAYS = 30;

export const ANALYTICS_EVENTS = [
  "page_view",
  "feed_item_impression",
  "story_open",
  "search_submitted",
  "compare_view",
  "meme_brief_view",
  "handoff_created",
  "claim_created",
  "feedback_submitted",
  "caption_validated",
  "source_directory_view",
  "status_page_view",
] as const;
export type AnalyticsEventName = (typeof ANALYTICS_EVENTS)[number];

export const ANALYTICS_ROUTES = ["/", "/story/:id", "/compare/:clusterId", "/search", "/sources", "/sources/:id", "/status", "/brief/:storyId", "/queue", "/methodology"] as const;
export const ANALYTICS_SURFACES = ["web", "api", "mcp"] as const;
export const ANALYTICS_OUTCOMES = ["ok", "empty", "error", "blocked"] as const;
export const ANALYTICS_DURATION_BUCKETS = ["<1s", "1-3s", "3-10s", ">10s"] as const;
export const ANALYTICS_VIEWPORTS = ["mobile", "tablet", "desktop"] as const;

/** Allowed coarse props per event (no free text, no identifiers, nothing political/personal). */
export const ALLOWED_EVENT_PROPS: Record<AnalyticsEventName, string[]> = {
  page_view: ["route", "surface", "viewport"],
  feed_item_impression: ["route", "surface", "viewport"],
  story_open: ["route", "surface", "viewport", "durationBucket"],
  search_submitted: ["surface", "outcome", "durationBucket"],
  compare_view: ["surface", "viewport", "durationBucket"],
  meme_brief_view: ["surface", "viewport"],
  handoff_created: ["surface", "outcome"],
  claim_created: ["surface", "outcome"],
  feedback_submitted: ["surface", "outcome"],
  caption_validated: ["surface", "outcome"],
  source_directory_view: ["surface", "viewport"],
  status_page_view: ["surface", "viewport"],
};

/** Keys or values containing these terms are never accepted in analytics events. */
export const FORBIDDEN_ANALYTICS_FIELDS = [
  "bias",
  "lean",
  "political",
  "party",
  "vote",
  "voter",
  "ideology",
  "religion",
  "ethnicity",
  "race",
  "gender",
  "sexual",
  "health",
  "union",
  "email",
  "name",
  "ip",
  "userid",
  "user_id",
  "deviceid",
  "device_id",
  "sessionid",
  "session_id",
  "cookie",
  "query",
  "note",
  "headline",
  "title",
  "url",
  "handle",
  "location",
  "postcode",
  "age",
] as const;

const PROP_ENUMS: Record<string, readonly string[]> = {
  route: ANALYTICS_ROUTES,
  surface: ANALYTICS_SURFACES,
  outcome: ANALYTICS_OUTCOMES,
  durationBucket: ANALYTICS_DURATION_BUCKETS,
  viewport: ANALYTICS_VIEWPORTS,
};

export const AnalyticsPropsSchema = z
  .object({
    route: z.enum(ANALYTICS_ROUTES).optional(),
    surface: z.enum(ANALYTICS_SURFACES).optional(),
    outcome: z.enum(ANALYTICS_OUTCOMES).optional(),
    durationBucket: z.enum(ANALYTICS_DURATION_BUCKETS).optional(),
    viewport: z.enum(ANALYTICS_VIEWPORTS).optional(),
  })
  .strict();

export const AnalyticsEventSchema = z
  .object({
    event: z.enum(ANALYTICS_EVENTS),
    ts: z.string().datetime(),
    consent: z.literal(true),
    props: AnalyticsPropsSchema.default({}),
  })
  .strict();
export type AnalyticsEvent = z.infer<typeof AnalyticsEventSchema>;

export const ANALYTICS_TAXONOMY = {
  version: ANALYTICS_TAXONOMY_VERSION,
  consentRequired: true,
  identifiersAllowed: false,
  politicalProfileFieldsAllowed: false,
  freeTextAllowed: false,
  minAggregateCount: ANALYTICS_MIN_AGGREGATE_COUNT,
  retentionDays: ANALYTICS_RETENTION_DAYS,
  events: ANALYTICS_EVENTS,
  allowedPropsByEvent: ALLOWED_EVENT_PROPS,
  forbiddenFieldTerms: FORBIDDEN_ANALYTICS_FIELDS,
  propEnums: PROP_ENUMS,
  rule: "Consent-gated allowlisted events only; coarse enum props; no identifiers/free text/political-profile fields; outputs aggregated with cells < minAggregateCount suppressed; 30-day retention.",
} as const;

function scanForbidden(input: unknown, violations: string[], path = "root"): void {
  if (input === null || input === undefined) return;
  if (Array.isArray(input)) {
    input.forEach((v, i) => scanForbidden(v, violations, `${path}[${i}]`));
    return;
  }
  if (typeof input === "object") {
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      const lk = k.toLowerCase();
      if (FORBIDDEN_ANALYTICS_FIELDS.some((f) => lk.includes(f))) violations.push(`forbidden field at ${path}.${k}`);
      scanForbidden(v, violations, `${path}.${k}`);
    }
    return;
  }
  if (typeof input === "string") {
    const lv = input.toLowerCase();
    for (const f of FORBIDDEN_ANALYTICS_FIELDS) {
      if (f.length > 3 && lv === f) violations.push(`forbidden value at ${path}`);
    }
  }
}

/** Validate one analytics event against the taxonomy; returns violations (empty = accepted). */
export function validateAnalyticsEvent(input: unknown): { ok: boolean; event: AnalyticsEvent | null; violations: string[] } {
  const violations: string[] = [];
  scanForbidden(input, violations);
  const parsed = AnalyticsEventSchema.safeParse(input);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) violations.push(`${issue.path.join(".") || "(root)"}: ${issue.message}`);
    return { ok: false, event: null, violations: [...new Set(violations)] };
  }
  const ev = parsed.data;
  const allowedProps = new Set(ALLOWED_EVENT_PROPS[ev.event]);
  for (const [k, v] of Object.entries(ev.props)) {
    if (v === undefined) continue;
    if (!allowedProps.has(k)) violations.push(`prop "${k}" not allowed for ${ev.event}`);
    else if (!(PROP_ENUMS[k] ?? []).includes(String(v))) violations.push(`prop "${k}" has invalid enum value`);
  }
  if (!Number.isFinite(Date.parse(ev.ts))) violations.push("ts is not a valid datetime");
  return { ok: violations.length === 0, event: violations.length === 0 ? ev : null, violations: [...new Set(violations)] };
}

export function analyticsRetentionCutoff(now: Date, retentionDays: number = ANALYTICS_RETENTION_DAYS): string {
  return new Date(now.getTime() - Math.max(1, retentionDays) * 86_400_000).toISOString();
}

export interface AnalyticsAggregateGroup {
  event: AnalyticsEventName;
  dimension: string;
  value: string;
  count: number | null;
  suppressed: boolean;
}

/** Aggregate validated events into coarse counts; cells below minCount are suppressed (k-anonymity). */
export function aggregateAnalyticsEvents(
  events: AnalyticsEvent[],
  opts: { minCount?: number; now?: Date } = {},
): {
  version: string;
  minAggregateCount: number;
  totalEvents: number;
  groups: AnalyticsAggregateGroup[];
  suppressedGroups: number;
  retentionDays: number;
  aggregatesOnly: true;
} {
  const minCount = Math.max(2, Math.floor(opts.minCount ?? ANALYTICS_MIN_AGGREGATE_COUNT));
  const counts = new Map<string, { event: AnalyticsEventName; dimension: string; value: string; count: number }>();
  for (const ev of events) {
    const add = (dimension: string, value: string) => {
      const key = `${ev.event}|${dimension}|${value}`;
      const cur = counts.get(key) ?? { event: ev.event, dimension, value, count: 0 };
      cur.count++;
      counts.set(key, cur);
    };
    add("event", "all");
    for (const [k, v] of Object.entries(ev.props)) {
      if (v !== undefined) add(k, String(v));
    }
  }
  const groups = [...counts.values()]
    .sort((a, b) => a.event.localeCompare(b.event) || a.dimension.localeCompare(b.dimension) || a.value.localeCompare(b.value))
    .map((g) => (g.count < minCount ? { ...g, count: null, suppressed: true } : { ...g, suppressed: false }));
  return {
    version: ANALYTICS_TAXONOMY_VERSION,
    minAggregateCount: minCount,
    totalEvents: events.length,
    groups,
    suppressedGroups: groups.filter((g) => g.suppressed).length,
    retentionDays: ANALYTICS_RETENTION_DAYS,
    aggregatesOnly: true,
  };
}
