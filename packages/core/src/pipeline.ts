import {
  sanitizeText,
  sanitizeUrl,
  type Feed,
  type FeedItem,
  type Publisher,
  type Story,
  type StoryCluster,
} from "@biaslens/shared";
import { canonicalizeUrl } from "./url";
import { computeContentHash, dedupeStories, type DedupeGroup, type DedupeOptions } from "./dedupe";
import { simhash64 } from "./text";
import { classifyTopics } from "./scoring";
import { clusterStories, type ClusterOptions } from "./cluster";
import { idFromHash } from "./hash";

export interface PipelineItem {
  item: FeedItem;
  feed: Feed;
  publisher?: Publisher;
}

export interface NormalizeOptions {
  now?: Date;
}

function toIsoOrNull(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const t = Date.parse(raw);
  if (!Number.isFinite(t)) return null;
  // Reject absurd timestamps (before 1990 or > 2 days in future) to avoid bad feed data poisoning freshness.
  if (t < Date.UTC(1990, 0, 1)) return null;
  if (t > Date.now() + 2 * 86400_000) return null;
  return new Date(t).toISOString();
}

export function normalizeArticle(input: PipelineItem, opts: NormalizeOptions = {}): Story | null {
  const { item, feed, publisher } = input;
  const now = opts.now ?? new Date();
  const title = sanitizeText(item.title, 500);
  if (!title) return null;
  const url = sanitizeUrl(item.url);
  if (!url) return null;
  const canonicalUrl = canonicalizeUrl(url);
  if (!canonicalUrl) return null;

  const metadataOnly = feed.licenceStatus === "metadata_only" || feed.licenceStatus === "licensed_wire";
  const limitRaw = Math.min(feed.excerptLimit ?? 280, 280);
  const limit = metadataOnly || feed.paywall ? Math.min(limitRaw, 160) : limitRaw;
  let excerpt: string | null = null;
  if (!metadataOnly && limit > 0 && item.excerpt) {
    const clean = sanitizeText(item.excerpt, limit);
    excerpt = clean ? clean : null;
  }

  const publishedAt = toIsoOrNull(item.publishedAt);
  const updatedAt = toIsoOrNull(item.updatedAt);
  const guid = item.guid ? sanitizeText(item.guid, 200) || null : null;
  const author = item.author ? sanitizeText(item.author, 120) || null : null;
  const rawLanguage = (item.language || feed.language || publisher?.language || "en").toLowerCase();
  const language = /^[a-z]{2}(-[a-z0-9]+)*$/.test(rawLanguage) ? rawLanguage : "en";
  const topics = classifyTopics(`${title} ${excerpt ?? ""}`);
  const id = idFromHash("st", `${feed.sourceId}|${canonicalUrl || `${feed.id}|${guid ?? title}`}`, 16);
  const contentHash = computeContentHash(title, excerpt, publishedAt);
  const simhash = simhash64(`${title} ${excerpt ?? ""}`);

  return {
    id,
    sourceId: feed.sourceId,
    feedId: feed.id,
    title,
    excerpt,
    url,
    canonicalUrl,
    guid,
    author,
    publishedAt,
    fetchedAt: now.toISOString(),
    updatedAt,
    language,
    topics,
    entities: [],
    rights: {
      licenceStatus: feed.licenceStatus,
      excerptLimit: limit,
      imageRights: feed.imageRights,
      attributionText: feed.attributionText ?? publisher?.attributionText,
      paywall: feed.paywall,
    },
    contentHash,
    simhash,
    clusterId: null,
    duplicateOf: null,
    lifecycle: "active",
  };
}

export interface PipelineOptions {
  now?: Date;
  publishers?: Publisher[];
  feeds?: Feed[];
  dedupe?: DedupeOptions;
  cluster?: Partial<ClusterOptions>;
}

export interface PipelineResult {
  stories: Story[];
  clusters: StoryCluster[];
  duplicateGroups: DedupeGroup[];
  normalizationRejected: number;
}

export function runPipeline(items: PipelineItem[], opts: PipelineOptions = {}): PipelineResult {
  const now = opts.now ?? new Date();
  const normalized: Story[] = [];
  let rejected = 0;
  for (const it of items) {
    const s = normalizeArticle(it, { now });
    if (s) normalized.push(s);
    else rejected++;
  }
  // De-duplicate identical IDs produced within the same batch (same URL from overlapping feeds/sources).
  const seenIds = new Set<string>();
  const unique = normalized.filter((s) => {
    if (seenIds.has(s.id)) return false;
    seenIds.add(s.id);
    return true;
  });

  const publishers = opts.publishers ?? [];
  const feeds = opts.feeds ?? [];
  const trustTierBySource: Record<string, number> = {};
  const ownershipTypeBySource: Record<string, string> = {};
  const sourceNameBySource: Record<string, string> = {};
  for (const p of [...publishers, ...feeds.map((f) => ({ id: f.sourceId, name: f.attributionText, trustTier: 3, ownershipType: f.region }))]) {
    if (trustTierBySource[p.id] === undefined) trustTierBySource[p.id] = p.id === undefined ? 3 : ((p as { trustTier?: number }).trustTier ?? 3);
    if (ownershipTypeBySource[p.id] === undefined) ownershipTypeBySource[p.id] = (p as { ownershipType?: string }).ownershipType ?? "unknown";
    if (sourceNameBySource[p.id] === undefined) sourceNameBySource[p.id] = p.name;
  }
  // publishers override feed fallbacks
  for (const p of publishers) {
    trustTierBySource[p.id] = p.trustTier;
    ownershipTypeBySource[p.id] = p.ownershipType;
    sourceNameBySource[p.id] = p.name;
  }

  const { stories: deduped, groups } = dedupeStories(unique, {
    trustTierBySource,
    ...(opts.dedupe ?? {}),
  });
  const { stories, clusters } = clusterStories(deduped, {
    now,
    trustTierBySource,
    ownershipTypeBySource,
    sourceNameBySource,
    ...(opts.cluster ?? {}),
  });
  // Attach topics if clustering added none; pipeline already classified.
  return { stories, clusters, duplicateGroups: groups, normalizationRejected: rejected };
}
