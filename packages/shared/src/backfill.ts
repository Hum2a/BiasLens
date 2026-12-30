/** Historical backfill strategy and per-licence import limits (PRJ-5605). */
import { z } from "zod";
import type { Feed, LicenceStatus, SourceRegistry } from "./schemas";

export const BACKFILL_POLICY_VERSION = "backfill-policy-v1";
export const DEFAULT_BACKFILL_MAX_ITEMS_PER_RUN = 2000;

export interface BackfillLicenceRule {
  licenceStatus: LicenceStatus;
  historicalImportAllowed: boolean;
  maxLookbackDays: number;
  maxItemsPerFeed: number;
  maxItemsPerRun: number;
  requiresWrittenLicence: boolean;
  notes: string;
}

/**
 * Conservative per-licence historical import limits. Historical backfill is metadata/excerpt-only
 * within the feed's existing excerptLimit; no full article text, paywall bypass or publisher images.
 */
export const BACKFILL_LICENCE_RULES: Record<LicenceStatus, BackfillLicenceRule> = {
  open_feed: {
    licenceStatus: "open_feed",
    historicalImportAllowed: true,
    maxLookbackDays: 90,
    maxItemsPerFeed: 500,
    maxItemsPerRun: 1000,
    requiresWrittenLicence: false,
    notes: "Public open RSS/Atom/JSON/sitemap feeds; respect robots/ToS and current-feed retention. Metadata/excerpt only.",
  },
  api_free: {
    licenceStatus: "api_free",
    historicalImportAllowed: true,
    maxLookbackDays: 30,
    maxItemsPerFeed: 300,
    maxItemsPerRun: 600,
    requiresWrittenLicence: false,
    notes: "Free public API tier (e.g. GDELT/Guardian free); preserve provider attribution and rate limits; no paid tier.",
  },
  api_key_free_tier: {
    licenceStatus: "api_key_free_tier",
    historicalImportAllowed: true,
    maxLookbackDays: 30,
    maxItemsPerFeed: 300,
    maxItemsPerRun: 600,
    requiresWrittenLicence: false,
    notes: "Free-tier keyed API; keep within free quota; never use paid credits or higher tier without approval.",
  },
  licensed: {
    licenceStatus: "licensed",
    historicalImportAllowed: true,
    maxLookbackDays: 365,
    maxItemsPerFeed: 2000,
    maxItemsPerRun: 5000,
    requiresWrittenLicence: true,
    notes: "Written licence required with non-expired licenceCheckedAt/licenceExpiresAt; backfill capped to contract period (max 365d default).",
  },
  metadata_only: {
    licenceStatus: "metadata_only",
    historicalImportAllowed: false,
    maxLookbackDays: 0,
    maxItemsPerFeed: 0,
    maxItemsPerRun: 0,
    requiresWrittenLicence: false,
    notes: "No historical backfill: current metadata-only polling only; stored excerpts must be null.",
  },
  licensed_wire: {
    licenceStatus: "licensed_wire",
    historicalImportAllowed: false,
    maxLookbackDays: 0,
    maxItemsPerFeed: 0,
    maxItemsPerRun: 0,
    requiresWrittenLicence: true,
    notes: "Wire/licensed content disabled for backfill unless a specific written contract permits historical import; metadata-only current polling only.",
  },
  terms_forbid: {
    licenceStatus: "terms_forbid",
    historicalImportAllowed: false,
    maxLookbackDays: 0,
    maxItemsPerFeed: 0,
    maxItemsPerRun: 0,
    requiresWrittenLicence: true,
    notes: "The publisher's terms rule out this use: no polling, no backfill, and stored stories stay hidden until written permission is recorded.",
  },
  unknown: {
    licenceStatus: "unknown",
    historicalImportAllowed: false,
    maxLookbackDays: 0,
    maxItemsPerFeed: 0,
    maxItemsPerRun: 0,
    requiresWrittenLicence: true,
    notes: "Unknown licence: no historical import until legal review records licence/ToS/robots status.",
  },
};

export interface BackfillPolicy {
  version: string;
  enabled: boolean;
  globalMaxLookbackDays: number | null;
  globalMaxItemsPerRun: number;
  rules: Record<LicenceStatus, BackfillLicenceRule>;
}

export function resolveBackfillPolicy(env: Record<string, string | undefined> = {}): BackfillPolicy {
  const enabled = env.BACKFILL_ENABLED !== "false";
  const rawDaysStr = env.BACKFILL_MAX_LOOKBACK_DAYS;
  const rawDays = rawDaysStr !== undefined && rawDaysStr !== "" ? Number(rawDaysStr) : NaN;
  const globalMaxLookbackDays = Number.isFinite(rawDays) && rawDays >= 0 ? Math.min(3650, Math.floor(rawDays)) : null;
  const rawRunStr = env.BACKFILL_MAX_ITEMS_PER_RUN;
  const rawRun = rawRunStr !== undefined && rawRunStr !== "" ? Number(rawRunStr) : NaN;
  const globalMaxItemsPerRun = Number.isFinite(rawRun) && rawRun >= 0 ? Math.min(50_000, Math.floor(rawRun)) : DEFAULT_BACKFILL_MAX_ITEMS_PER_RUN;
  return {
    version: BACKFILL_POLICY_VERSION,
    enabled,
    globalMaxLookbackDays,
    globalMaxItemsPerRun,
    rules: BACKFILL_LICENCE_RULES,
  };
}

export interface FeedBackfillPlan {
  feedId: string;
  sourceId: string;
  licenceStatus: LicenceStatus;
  allowed: boolean;
  reasons: string[];
  maxLookbackDays: number;
  maxItemsPerFeed: number;
  requestedFrom: string | null;
  requestedTo: string | null;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  effectiveWindowDays: number;
  maxItems: number;
  metadataOnly: boolean;
  requiresWrittenLicence: boolean;
  notes: string;
}

function isoDay(ms: number): string {
  return new Date(ms).toISOString();
}

/** Plan historical backfill for a single feed under its licence, robots, expiry and paywall limits. */
export function planFeedBackfill(input: {
  feed: Feed;
  now?: Date;
  from?: string | null;
  to?: string | null;
  requestedItems?: number | null;
  env?: Record<string, string | undefined>;
}): FeedBackfillPlan {
  const now = input.now ?? new Date();
  const nowMs = now.getTime();
  const policy = resolveBackfillPolicy(input.env ?? {});
  const rule = policy.rules[input.feed.licenceStatus] ?? policy.rules.unknown;
  const reasons: string[] = [];
  let maxLookbackDays = rule.maxLookbackDays;
  if (policy.globalMaxLookbackDays !== null) maxLookbackDays = Math.min(maxLookbackDays, policy.globalMaxLookbackDays);
  const licenceAllows = rule.historicalImportAllowed;
  if (!policy.enabled) reasons.push("backfill_disabled");
  if (!input.feed.enabled) reasons.push("feed_disabled");
  if (!licenceAllows) reasons.push(`licence_not_allowed:${input.feed.licenceStatus}`);
  if (rule.requiresWrittenLicence) {
    if (!input.feed.licenceCheckedAt) reasons.push("written_licence_check_missing");
    if (!input.feed.licenceExpiresAt) reasons.push("written_licence_expiry_missing");
  }
  if (input.feed.licenceExpiresAt && Number.isFinite(Date.parse(input.feed.licenceExpiresAt)) && Date.parse(input.feed.licenceExpiresAt) <= nowMs) reasons.push("licence_expired");
  if (input.feed.paywall && input.feed.licenceStatus !== "licensed") reasons.push("paywall_no_historical_backfill");
  if (input.feed.robotsStatus !== "checked" && input.feed.robotsStatus !== "api") reasons.push(`robots_not_approved:${input.feed.robotsStatus || "unknown"}`);
  const allowed = reasons.length === 0 && maxLookbackDays > 0 && rule.maxItemsPerFeed > 0;
  const toMs = input.to && Number.isFinite(Date.parse(input.to)) ? Math.min(Date.parse(input.to), nowMs) : nowMs;
  const requestedFromMs = input.from && Number.isFinite(Date.parse(input.from)) ? Date.parse(input.from) : toMs - maxLookbackDays * 86_400_000;
  const earliestMs = toMs - maxLookbackDays * 86_400_000;
  const effectiveFromMs = Math.max(requestedFromMs, earliestMs);
  const effectiveWindowDays = Math.max(0, Math.round(((toMs - effectiveFromMs) / 86_400_000) * 100) / 100);
  if (allowed && requestedFromMs < earliestMs) reasons.push("lookback_clamped_to_licence_limit");
  const requestedItems = input.requestedItems !== undefined && input.requestedItems !== null && Number.isFinite(Number(input.requestedItems)) ? Math.max(0, Math.floor(Number(input.requestedItems))) : rule.maxItemsPerFeed;
  const maxItems = allowed ? Math.max(0, Math.min(requestedItems, rule.maxItemsPerFeed, policy.globalMaxItemsPerRun)) : 0;
  return {
    feedId: input.feed.id,
    sourceId: input.feed.sourceId,
    licenceStatus: input.feed.licenceStatus,
    allowed,
    reasons,
    maxLookbackDays,
    maxItemsPerFeed: rule.maxItemsPerFeed,
    requestedFrom: input.from ?? null,
    requestedTo: input.to ?? null,
    effectiveFrom: allowed ? isoDay(effectiveFromMs) : null,
    effectiveTo: allowed ? isoDay(toMs) : null,
    effectiveWindowDays,
    maxItems,
    metadataOnly: input.feed.licenceStatus === "metadata_only" || input.feed.licenceStatus === "licensed_wire",
    requiresWrittenLicence: rule.requiresWrittenLicence,
    notes: rule.notes,
  };
}

export interface BackfillPlanReport {
  version: string;
  generatedAt: string;
  policy: { enabled: boolean; globalMaxLookbackDays: number | null; globalMaxItemsPerRun: number; version: string };
  query: { from: string | null; to: string | null; sourceId: string | null; includeDisabled: boolean };
  totals: { feedsConsidered: number; allowed: number; denied: number; plannedItems: number; plannedItemsWithinRunCap: number; clampedLookback: number };
  items: FeedBackfillPlan[];
  notes: string[];
}

/** Build a deterministic backfill plan across registry feeds (no fetching, no writes). */
export function planRegistryBackfill(input: {
  registry: SourceRegistry;
  now?: Date;
  from?: string | null;
  to?: string | null;
  sourceId?: string | null;
  requestedItems?: number | null;
  includeDisabled?: boolean;
  env?: Record<string, string | undefined>;
}): BackfillPlanReport {
  const now = input.now ?? new Date();
  const policy = resolveBackfillPolicy(input.env ?? {});
  const feeds = input.registry.feeds.filter((f) => (input.includeDisabled ? true : f.enabled)).filter((f) => !input.sourceId || f.sourceId === input.sourceId);
  const items = feeds.map((feed) => planFeedBackfill({ feed, now, from: input.from, to: input.to, requestedItems: input.requestedItems, env: input.env }));
  const allowed = items.filter((i) => i.allowed);
  return {
    version: BACKFILL_POLICY_VERSION,
    generatedAt: now.toISOString(),
    policy: { enabled: policy.enabled, globalMaxLookbackDays: policy.globalMaxLookbackDays, globalMaxItemsPerRun: policy.globalMaxItemsPerRun, version: BACKFILL_POLICY_VERSION },
    query: { from: input.from ?? null, to: input.to ?? null, sourceId: input.sourceId ?? null, includeDisabled: input.includeDisabled === true },
    totals: {
      feedsConsidered: items.length,
      allowed: allowed.length,
      denied: items.length - allowed.length,
      plannedItems: allowed.reduce((sum, i) => sum + i.maxItems, 0),
      plannedItemsWithinRunCap: Math.min(allowed.reduce((sum, i) => sum + i.maxItems, 0), policy.enabled ? policy.globalMaxItemsPerRun : 0),
      clampedLookback: items.filter((i) => i.reasons.includes("lookback_clamped_to_licence_limit")).length,
    },
    items,
    notes: [
      "Plan only: no historical data is fetched or imported by this report.",
      "Historical import is metadata/excerpt-only within each feed's excerptLimit; full article text, paywall/login bypass and publisher images are never backfilled.",
      "Apply global run cap BACKFILL_MAX_ITEMS_PER_RUN (default 2000) across feeds before executing any backfill; use raw-archive replay or permitted historical API windows with checkpoints/idempotent dedupe.",
      "Written licence feeds require non-expired licenceCheckedAt/licenceExpiresAt; licensed_wire/metadata_only/unknown licences are denied historical backfill.",
    ],
  };
}

/** Rebuild stories from kept feed copies (PRJ-6083). */
export const ReplayRequestSchema = z
  .object({
    step: z.enum(["estimate", "compare", "promote"]).default("estimate"),
    from: z.string().datetime({ offset: true }),
    to: z.string().datetime({ offset: true }),
    sourceId: z.string().min(1).max(80).optional(),
    feedId: z.string().min(1).max(120).optional(),
    /** Feed copies to read in one run. */
    limit: z.number().int().min(1).max(60).optional(),
    comparisonId: z.string().regex(/^rpl_[a-f0-9]{20}$/).optional(),
    reason: z.string().trim().min(5).max(300).optional(),
  })
  .strict();
export type ReplayRequestInput = z.infer<typeof ReplayRequestSchema>;
