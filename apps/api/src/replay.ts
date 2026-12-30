/**
 * Rebuild stored stories from the feed copies we kept, without asking any outlet again (PRJ-6083).
 *
 * Three steps: estimate, compare, promote. Only the article is rebuilt (headline, summary, language, topics, names and
 * the like). Scores and grouping depend on the whole update and already have their own repair, so they are left alone.
 */
import { normalizeArticle, sha256Hex } from "@biaslens/core";
import { parseStoredFeed } from "@biaslens/ingestion";
import { planFeedBackfill, type Feed, type RawArchiveRecord, type SourceRegistry, type Story } from "@biaslens/shared";
import { restoreRawArchive, type RawArchiveBucket } from "./archive";
import type { Store } from "./store";

export const REPLAY_VERSION = "archive-replay-v1";
export const REPLAY_DEFAULT_COPIES = 20;
export const REPLAY_MAX_COPIES = 60;
/** A Worker has 128 MB of memory; copies are read one at a time, and this bounds the time a request takes. */
export const REPLAY_MAX_BYTES = 12_000_000;

/** What a replay may change. Dates are not here: the first date a feed gave is kept on purpose. */
export const REPLAY_FIELDS = ["title", "excerpt", "language", "contentHash", "simhash", "topics", "topicLabels", "entities", "sentiment", "satire", "syndication", "geo", "ukRelevance", "numericClaims", "personas", "ukCalendarHooks"] as const;
type ReplayField = (typeof REPLAY_FIELDS)[number];

type ReplayStore = Pick<Store, "listRawArchive" | "getRawArchive" | "listRawArchiveLinks" | "listStoriesFromArchive" | "getStories" | "listClusters" | "listSourceQuarantines">;

export interface ReplayRequest {
  from: string;
  to: string;
  sourceId?: string;
  feedId?: string;
  limit?: number;
}

export interface ReplayPlan {
  version: typeof REPLAY_VERSION;
  window: { from: string; to: string };
  copies: { contentHash: string; feedId: string; sourceId: string; fetchedAt: string; originalBytes: number; stories: number }[];
  leftOut: { reason: string; copies: number }[];
  estimate: { copiesRead: number; bytesRead: number; storiesCompared: number; maxRowsWritten: number; aiCalls: 0; aiCostUsd: 0 };
}

export interface ReplayChange {
  storyId: string;
  sourceId: string;
  contentHash: string;
  fields: ReplayField[];
  before: { title: string; topics: string[] };
  after: { title: string; topics: string[] };
}

export interface ReplayComparison {
  /** Names exactly this set of changes. Promoting needs it, so nobody can apply changes they have not seen. */
  comparisonId: string;
  unchanged: number;
  changed: number;
  /** In a kept copy, but not stored: dropped by a filter, expired or deleted. Never added back. */
  notStored: number;
  /** The stored story comes from another copy, so this one is not compared. */
  otherCopy: number;
  removed: number;
  unreadable: { contentHash: string; feedId: string; reason: string }[];
  versions: { before: Record<string, number>; after: Record<string, number> };
  changes: ReplayChange[];
}

const LIVE = new Set(["active", "ingested"]);

/** JSON with sorted keys: one database gives object keys back in a different order. */
function stable(v: unknown): string {
  return JSON.stringify(v ?? null, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).filter(([, y]) => y !== undefined).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
}

export async function planReplay(input: { store: ReplayStore; registry: SourceRegistry; request: ReplayRequest; now: Date; env?: Record<string, string | undefined> }): Promise<{ plan: ReplayPlan; stories: Story[] }> {
  const { store, registry, request } = input;
  const leftOut = new Map<string, number>();
  const skip = (reason: string) => leftOut.set(reason, (leftOut.get(reason) ?? 0) + 1);
  const feeds = new Map(registry.feeds.map((f) => [f.id, f]));
  const quarantined = new Set(((await store.listSourceQuarantines?.(true)) ?? []).map((q) => q.sourceId));
  const allowed = new Map<string, string | null>();
  const refusal = (feed: Feed | undefined): string | null => {
    if (!feed) return "feed_not_in_registry";
    if (!allowed.has(feed.id)) {
      const p = planFeedBackfill({ feed, now: input.now, env: input.env });
      allowed.set(feed.id, quarantined.has(feed.sourceId) ? "outlet_quarantined" : p.allowed ? null : (p.reasons[0] ?? "licence_not_allowed"));
    }
    return allowed.get(feed.id)!;
  };
  const from = Date.parse(request.from);
  const to = Date.parse(request.to);
  const candidates: RawArchiveRecord[] = [];
  for (const r of await store.listRawArchive()) {
    const at = Date.parse(r.fetchedAt);
    const feed = feeds.get(r.feedId);
    if (!(at >= from && at < to) || (request.feedId && r.feedId !== request.feedId) || (request.sourceId && (feed?.sourceId ?? r.sourceId) !== request.sourceId)) continue;
    const no = Date.parse(r.expiresAt) <= input.now.getTime() ? "copy_expired" : refusal(feed);
    if (no) skip(no);
    else candidates.push(r);
  }
  const all = await store.listStoriesFromArchive(candidates.map((r) => r.contentHash));
  const byHash = new Map<string, Story[]>();
  for (const s of all) byHash.set(s.rawHash!, [...(byHash.get(s.rawHash!) ?? []), s]);
  const copies: ReplayPlan["copies"] = [];
  let bytes = 0;
  const limit = Math.min(Math.max(request.limit ?? REPLAY_DEFAULT_COPIES, 1), REPLAY_MAX_COPIES);
  for (const r of candidates.sort((a, b) => b.fetchedAt.localeCompare(a.fetchedAt) || a.contentHash.localeCompare(b.contentHash))) {
    const stories = byHash.get(r.contentHash)?.length ?? 0;
    if (!stories) skip("no_stored_story_uses_it");
    else if (copies.length >= limit || (copies.length > 0 && bytes + r.originalBytes > REPLAY_MAX_BYTES)) skip("over_the_limit_for_one_run");
    else {
      bytes += r.originalBytes;
      copies.push({ contentHash: r.contentHash, feedId: r.feedId, sourceId: feeds.get(r.feedId)!.sourceId, fetchedAt: r.fetchedAt, originalBytes: r.originalBytes, stories });
    }
  }
  const stories = copies.flatMap((c) => byHash.get(c.contentHash)!);
  return {
    stories,
    plan: {
      version: REPLAY_VERSION,
      window: { from: request.from, to: request.to },
      copies,
      leftOut: [...leftOut].map(([reason, n]) => ({ reason, copies: n })).sort((a, b) => b.copies - a.copies || a.reason.localeCompare(b.reason)),
      estimate: { copiesRead: copies.length, bytesRead: bytes, storiesCompared: stories.length, maxRowsWritten: stories.length, aiCalls: 0, aiCostUsd: 0 },
    },
  };
}

function versionsOf(s: Story): string[] {
  return [s.topicLabels, s.sentiment, s.satire, s.syndication, s.geo, s.ukRelevance, s.numericClaims, s.personas].flatMap((x) => {
    const v = (x as { version?: unknown } | null | undefined)?.version;
    return typeof v === "string" ? [v] : [];
  });
}

export async function compareReplay(input: { store: ReplayStore; bucket: RawArchiveBucket; registry: SourceRegistry; plan: ReplayPlan; stories: Story[] }): Promise<{ comparison: ReplayComparison; rebuilt: Story[] }> {
  const { store, plan } = input;
  const stored = new Map(input.stories.map((s) => [s.id, s]));
  // A story in a removed group is off limits even if its own row still says active.
  const hiddenGroups = new Set((await store.listClusters()).filter((c) => c.lifecycle === "takedown" || c.lifecycle === "quarantined").map((c) => c.id));
  const feeds = new Map(input.registry.feeds.map((f) => [f.id, f]));
  const publishers = new Map(input.registry.publishers.map((p) => [p.id, p]));
  const out: Omit<ReplayComparison, "comparisonId"> = { unchanged: 0, changed: 0, notStored: 0, otherCopy: 0, removed: 0, unreadable: [], versions: { before: {}, after: {} }, changes: [] };
  const rebuilt: Story[] = [];
  const seen = new Set<string>();
  const elsewhere = new Set<string>();
  const count = (to: Record<string, number>, s: Story) => versionsOf(s).forEach((v) => (to[v] = (to[v] ?? 0) + 1));
  for (const copy of plan.copies) {
    const feed = feeds.get(copy.feedId)!;
    let items: ReturnType<typeof parseStoredFeed>;
    try {
      const kept = await restoreRawArchive({ store, bucket: input.bucket, contentHash: copy.contentHash });
      if (!kept) {
        out.unreadable.push({ contentHash: copy.contentHash, feedId: copy.feedId, reason: "copy_missing" });
        continue;
      }
      items = parseStoredFeed(feed, kept.body);
    } catch (err) {
      out.unreadable.push({ contentHash: copy.contentHash, feedId: copy.feedId, reason: (err as Error)?.name ?? "Error" });
      continue;
    }
    if (!items) {
      out.unreadable.push({ contentHash: copy.contentHash, feedId: copy.feedId, reason: "sitemap_index" });
      continue;
    }
    for (const item of items) {
      const fresh = normalizeArticle({ item: { ...item, rawHash: copy.contentHash }, feed, publisher: publishers.get(feed.sourceId) }, { now: new Date(copy.fetchedAt) });
      if (!fresh || seen.has(fresh.id)) continue;
      const now = stored.get(fresh.id);
      if (!now || now.rawHash !== copy.contentHash) {
        elsewhere.add(fresh.id);
        continue;
      }
      seen.add(fresh.id);
      if (!LIVE.has(now.lifecycle) || (now.clusterId && hiddenGroups.has(now.clusterId))) {
        out.removed++;
        continue;
      }
      const fields = REPLAY_FIELDS.filter((f) => stable(now[f]) !== stable(fresh[f]));
      count(out.versions.before, now);
      count(out.versions.after, fresh);
      if (!fields.length) {
        out.unchanged++;
        continue;
      }
      out.changed++;
      out.changes.push({ storyId: now.id, sourceId: now.sourceId, contentHash: copy.contentHash, fields: [...fields], before: { title: now.title, topics: now.topics }, after: { title: fresh.title, topics: fresh.topics } });
      rebuilt.push({ ...now, ...Object.fromEntries(REPLAY_FIELDS.map((f) => [f, fresh[f]])) } as Story);
    }
  }
  const others = [...elsewhere].filter((id) => !seen.has(id));
  const known = new Set((await store.getStories(others)).map((s) => s.id));
  out.otherCopy = known.size;
  out.notStored = others.length - known.size;
  const comparisonId = `rpl_${sha256Hex(stable(rebuilt.map((s) => [s.id, s.rawHash, REPLAY_FIELDS.map((f) => s[f])]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))))).slice(0, 20)}`;
  return { comparison: { comparisonId, ...out }, rebuilt };
}
