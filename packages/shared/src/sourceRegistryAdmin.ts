/** Source registry admin CRUD contracts, diffing, revision records and retention-review triggers (PRJ-5487). */
import type { Feed, Publisher, SourceRegistry, Story } from "./schemas";

export const SOURCE_REGISTRY_ADMIN_VERSION = "source-registry-admin-v1";

export type SourceRegistryAction =
  | "source.registry.publisher_created"
  | "source.registry.publisher_updated"
  | "source.registry.publisher_deleted"
  | "source.registry.feed_created"
  | "source.registry.feed_updated"
  | "source.registry.feed_deleted";

export interface SourceRegistryRevisionRecord {
  revision: number;
  savedAt: string;
  savedBy: string;
  action: SourceRegistryAction;
  targetType: "publisher" | "feed";
  targetId: string;
  summary: string;
  notes: string | null;
  registry: SourceRegistry;
  requestId?: string | null;
}

export type SourceRegistryRevisionSummary = Omit<SourceRegistryRevisionRecord, "registry"> & {
  counts: { publishers: number; feeds: number; enabledFeeds: number };
};

export interface SourceRegistryRevisionFilter {
  targetType?: "publisher" | "feed";
  targetId?: string;
  limit?: number;
}

export function summariseRegistryRevision(rec: SourceRegistryRevisionRecord): SourceRegistryRevisionSummary {
  const { registry, ...meta } = rec;
  return {
    ...meta,
    requestId: rec.requestId ?? null,
    counts: { publishers: registry.publishers.length, feeds: registry.feeds.length, enabledFeeds: registry.feeds.filter((f) => f.enabled).length },
  };
}

/** Key names a feed may reference, and the only host each key may be sent to. */
const FEED_KEY_HOSTS: Record<string, string> = { GUARDIAN_API_KEY: "content.guardianapis.com" };

/**
 * Extra checks on a feed being created or edited. Polling sends the key named by `keyEnv` to the feed's
 * host, so an unrestricted value would let an edit send any Worker secret to any server.
 */
export function feedSafetyErrors(feed: Pick<Feed, "id" | "url" | "kind" | "keyEnv">): string[] {
  const errors: string[] = [];
  const url = new URL(feed.url);
  if (url.protocol !== "https:") errors.push(`feed ${feed.id} must use https`);
  if (url.username || url.password) errors.push(`feed ${feed.id} URL must not contain credentials`);
  if ([...url.searchParams.keys()].some((k) => /^(api[-_]?key|key|token|secret|password)$/i.test(k))) errors.push(`feed ${feed.id} URL must not contain an API key; use keyEnv`);
  if (feed.kind === "sitemap") errors.push(`feed ${feed.id} kind sitemap is not supported by the feeds table yet`);
  if (feed.keyEnv !== undefined) {
    const host = FEED_KEY_HOSTS[feed.keyEnv];
    if (!host) errors.push(`feed ${feed.id} keyEnv is not an approved feed key`);
    else if (url.hostname !== host) errors.push(`feed ${feed.id} keyEnv ${feed.keyEnv} may only be used with ${host}`);
  }
  return errors;
}

export interface SourceRegistryDiff {
  version: string;
  publishers: {
    added: string[];
    removed: string[];
    updated: { id: string; fields: string[] }[];
  };
  feeds: {
    added: string[];
    removed: string[];
    updated: { id: string; fields: string[] }[];
  };
  totals: {
    publishers: { before: number; after: number };
    feeds: { before: number; after: number };
    enabledFeeds: { before: number; after: number };
  };
}

export interface SourceRegistryRetentionReview {
  required: boolean;
  reason: "licence_expired" | "feed_disabled" | "feed_deleted" | null;
  feedId: string | null;
  sourceId: string | null;
  affectedStoryIds: string[];
  flagged: boolean;
  reviewRoute: "/api/v1/admin/retention/plan";
  message: string;
}

export const PUBLISHER_INPUT_FIELDS = [
  "id",
  "name",
  "homepage",
  "ownership",
  "ownershipType",
  "region",
  "language",
  "verticals",
  "trustTier",
  "attributionText",
  "notes",
] as const;

export const FEED_INPUT_FIELDS = [
  "id",
  "sourceId",
  "kind",
  "url",
  "enabled",
  "requiresKey",
  "keyEnv",
  "cadenceMinutes",
  "priority",
  "licenceStatus",
  "paywall",
  "excerptLimit",
  "imageRights",
  "attributionText",
  "tosUrl",
  "tosCheckedAt",
  "licenceCheckedAt",
  "licenceExpiresAt",
  "robotsStatus",
  "region",
  "language",
  "query",
  "notes",
] as const;

export const IMMUTABLE_PUBLISHER_FIELDS = ["id"] as const;
export const IMMUTABLE_FEED_FIELDS = ["id", "sourceId"] as const;

/** Return any keys not allowed for the input (prevents accidental secret/key material being stored). */
export function unknownRegistryFields(raw: Record<string, unknown>, allowed: readonly string[]): string[] {
  const allow = new Set(allowed);
  return Object.keys(raw).filter((k) => !allow.has(k)).sort();
}

function diffById<T extends { id: string }>(before: T[], after: T[]): { added: string[]; removed: string[]; updated: { id: string; fields: string[] }[] } {
  const b = new Map(before.map((x) => [x.id, x]));
  const a = new Map(after.map((x) => [x.id, x]));
  const added = [...a.keys()].filter((id) => !b.has(id)).sort();
  const removed = [...b.keys()].filter((id) => !a.has(id)).sort();
  const updated: { id: string; fields: string[] }[] = [];
  for (const [id, afterItem] of a) {
    const beforeItem = b.get(id);
    if (!beforeItem) continue;
    const keys = new Set([...Object.keys(beforeItem), ...Object.keys(afterItem)]);
    const fields = [...keys]
      .filter((k) => JSON.stringify((beforeItem as Record<string, unknown>)[k] ?? null) !== JSON.stringify((afterItem as Record<string, unknown>)[k] ?? null))
      .sort();
    if (fields.length) updated.push({ id, fields });
  }
  updated.sort((x, y) => x.id.localeCompare(y.id));
  return { added, removed, updated };
}

/** Deterministic diff between two registry snapshots (field lists omit unchanged values and secrets). */
export function diffSourceRegistry(before: SourceRegistry, after: SourceRegistry): SourceRegistryDiff {
  const publishers = diffById<Publisher>(before.publishers, after.publishers);
  const feeds = diffById<Feed>(before.feeds, after.feeds);
  return {
    version: SOURCE_REGISTRY_ADMIN_VERSION,
    publishers,
    feeds,
    totals: {
      publishers: { before: before.publishers.length, after: after.publishers.length },
      feeds: { before: before.feeds.length, after: after.feeds.length },
      enabledFeeds: {
        before: before.feeds.filter((f) => f.enabled).length,
        after: after.feeds.filter((f) => f.enabled).length,
      },
    },
  };
}

/** True when a registry change stops polling or the licence is expired and stored items need retention review. */
export function computeSourceRetentionReview(input: {
  before: Feed | undefined;
  after: Feed | undefined;
  fallbackFeedId?: string;
  fallbackSourceId?: string;
  stories: Pick<Story, "id" | "sourceId" | "feedId">[];
  now: Date;
}): SourceRegistryRetentionReview {
  const { before, after, now } = input;
  const wasEnabled = Boolean(before?.enabled);
  const expiryMs = after?.licenceExpiresAt ? Date.parse(after.licenceExpiresAt) : NaN;
  const licenceExpired = Number.isFinite(expiryMs) && expiryMs <= now.getTime();
  const disabled = Boolean(after) && after?.enabled === false;
  const deleted = Boolean(before) && !after;
  const newlyExpired = wasEnabled && after?.enabled === true && licenceExpired;
  const required = (wasEnabled && disabled) || newlyExpired || (wasEnabled && deleted);
  if (!required) {
    return {
      required: false,
      reason: null,
      feedId: after?.id ?? before?.id ?? input.fallbackFeedId ?? null,
      sourceId: after?.sourceId ?? before?.sourceId ?? input.fallbackSourceId ?? null,
      affectedStoryIds: [],
      flagged: false,
      reviewRoute: "/api/v1/admin/retention/plan",
      message: "No polling stop or licence expiry in this change; no retention review flag raised.",
    };
  }
  const feedId = after?.id ?? before?.id ?? input.fallbackFeedId ?? null;
  const sourceId = after?.sourceId ?? before?.sourceId ?? input.fallbackSourceId ?? null;
  const reason: SourceRegistryRetentionReview["reason"] = deleted ? "feed_deleted" : licenceExpired ? "licence_expired" : "feed_disabled";
  const affectedStoryIds = input.stories
    .filter((s) => (feedId ? s.feedId === feedId : sourceId ? s.sourceId === sourceId : false))
    .map((s) => s.id)
    .sort();
  const message =
    reason === "licence_expired"
      ? `Feed ${feedId} licence expired; polling stops and ${affectedStoryIds.length} stored item(s) are flagged for retention review.`
      : reason === "feed_deleted"
        ? `Feed ${feedId} was deleted; polling stops and ${affectedStoryIds.length} stored item(s) are flagged for retention review.`
        : `Feed ${feedId} was disabled; polling stops and ${affectedStoryIds.length} stored item(s) are flagged for retention review.`;
  return {
    required: true,
    reason,
    feedId,
    sourceId,
    affectedStoryIds,
    flagged: true,
    reviewRoute: "/api/v1/admin/retention/plan",
    message,
  };
}

/** True when the feed is metadata-only / paywalled or a licensed wire and must stay within the 160-char excerpt cap. */
export function isMetadataOnlyFeed(feed: { licenceStatus?: unknown; paywall?: unknown }): boolean {
  return feed.paywall === true || feed.licenceStatus === "metadata_only" || feed.licenceStatus === "licensed_wire";
}

/** Build a feed creation candidate with conservative defaults; still validated by the service against FeedSchema. */
export function prepareNewFeedInput(raw: Record<string, unknown>, publisher: Publisher): Record<string, unknown> {
  const paywall = raw.paywall === true;
  // Paywalled / licensed-wire feeds default to metadata-only, disabled until a written licence is recorded.
  const licenceStatus = raw.licenceStatus ?? (paywall ? "metadata_only" : "unknown");
  const metadataOnly = paywall || licenceStatus === "metadata_only" || licenceStatus === "licensed_wire";
  const defaultExcerpt = metadataOnly ? 160 : 280;
  const requestedExcerpt = typeof raw.excerptLimit === "number" && Number.isFinite(raw.excerptLimit) ? Math.max(0, Math.floor(raw.excerptLimit)) : defaultExcerpt;
  return {
    id: raw.id,
    sourceId: raw.sourceId ?? publisher.id,
    kind: raw.kind ?? "rss",
    url: raw.url,
    enabled: raw.enabled ?? false,
    requiresKey: raw.requiresKey,
    keyEnv: raw.keyEnv,
    cadenceMinutes: raw.cadenceMinutes ?? 60,
    priority: raw.priority ?? 3,
    licenceStatus,
    paywall,
    excerptLimit: metadataOnly ? Math.min(requestedExcerpt, 160) : requestedExcerpt,
    imageRights: raw.imageRights ?? "none",
    attributionText: raw.attributionText ?? publisher.attributionText,
    tosUrl: raw.tosUrl,
    tosCheckedAt: raw.tosCheckedAt,
    licenceCheckedAt: raw.licenceCheckedAt,
    licenceExpiresAt: raw.licenceExpiresAt,
    robotsStatus: raw.robotsStatus ?? "pending",
    region: raw.region ?? publisher.region,
    language: raw.language ?? publisher.language,
    query: raw.query,
    notes: raw.notes,
  };
}

export function prepareFeedPatchInput(existing: Feed, raw: Record<string, unknown>): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...existing, ...raw };
  // Metadata-only / paywalled / licensed_wire feeds can never exceed the 160-char excerpt boundary via admin edits.
  if (isMetadataOnlyFeed(merged) && typeof merged.excerptLimit === "number" && merged.excerptLimit > 160) {
    merged.excerptLimit = 160;
  }
  return merged;
}

export function preparePublisherPatchInput(existing: Publisher, raw: Record<string, unknown>): Record<string, unknown> {
  return { ...existing, ...raw };
}
