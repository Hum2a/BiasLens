import {
  inferOwnershipGroup,
  isUsableImageRights,
  sanitizeText,
  sanitizeUrl,
  type Feed,
  type FeedItem,
  type Publisher,
  type Story,
  type StoryCluster,
} from "@biaslens/shared";
import { canonicalizeUrl } from "./url";
import { buildDedupeKeys, computeContentHash, dedupeStories, type DedupeGroup, type DedupeOptions } from "./dedupe";
import { simhash64 } from "./text";
import { clusterStories, type ClusterOptions } from "./cluster";
import { RESCORES_PER_UPDATE, scoreStaleness, type Scorer } from "./scoreStage";
import { computeRisk } from "./scoring";
import { idFromHash } from "./hash";
import { detectLanguage } from "./language";
import { geoTagFor } from "./geo";
import { computeUkRelevance } from "./ukRelevance";
import { sectionTopic } from "./outletSections";
import { classifyTopicsDetailed, type TopicClassification } from "./topics";
import { extractNamedEntities } from "./ner";
import { computeSentimentDivergence } from "./sentiment";
import { detectSatire } from "./satire";
import { detectSyndication, buildSyndicationGroups, buildSyndicationGraph, computeCorroborationCredits } from "./syndication";
import { identifyUkCalendarHooks } from "./ukCalendar";
import { computePersonas } from "./personas";
import { extractNumericClaims } from "./numericClaims";
import { buildIndependentCorroboration } from "./corroboration";
import { computeFandomRelevance } from "./fandomRelevance";
import { computeVisualPotential } from "@biaslens/shared";
import { scoreCorpusNovelty } from "./novelty";
import { readPicture } from "./pictures";
import { classifyAngleNovelty } from "./angleNovelty";

export interface PipelineItem {
  item: FeedItem;
  feed: Feed;
  publisher?: Publisher;
}

export interface NormalizeOptions {
  now?: Date;
  /** Topics from a version on trial, for the items it applies to (PRJ-5715). */
  topicsFor?: (input: TopicInput) => TopicClassification | undefined;
}

/** What a topic classifier is given. */
export interface TopicInput {
  url: string;
  title: string;
  excerpt: string | null;
  categories: string[];
}

export function topicInput({ item, feed }: PipelineItem): TopicInput | null {
  const url = sanitizeUrl(item.url);
  const title = sanitizeText(item.title, 500);
  return url && title ? { url: canonicalizeUrl(url) ?? url, title, excerpt: cleanExcerpt(item, feed), categories: item.categories ?? [] } : null;
}

export const classifyTopicInput = (i: TopicInput, previous = false): TopicClassification =>
  classifyTopicsDetailed(`${i.title} ${i.excerpt ?? ""}`, { max: 3, categories: i.categories, section: sectionTopic(i.url), previous });

function parseTimestamp(raw: string | null | undefined, now: Date): { iso: string | null; clockSkew: boolean } {
  if (!raw) return { iso: null, clockSkew: false };
  const t = Date.parse(raw);
  if (!Number.isFinite(t)) return { iso: null, clockSkew: false };
  // Reject absurd timestamps (before 1990 or > 2 days in future) to avoid bad feed data poisoning freshness.
  if (t < Date.UTC(1990, 0, 1)) return { iso: null, clockSkew: false };
  if (t > now.getTime() + 2 * 86400_000) return { iso: null, clockSkew: true };
  return { iso: new Date(t).toISOString(), clockSkew: false };
}

function excerptLimit(feed: Feed): { metadataOnly: boolean; limit: number } {
  const metadataOnly = feed.licenceStatus === "metadata_only" || feed.licenceStatus === "licensed_wire";
  const limitRaw = Math.min(feed.excerptLimit ?? 280, 280);
  return { metadataOnly, limit: metadataOnly || feed.paywall ? Math.min(limitRaw, 160) : limitRaw };
}

function cleanExcerpt(item: FeedItem, feed: Feed): string | null {
  const { metadataOnly, limit } = excerptLimit(feed);
  return (!metadataOnly && limit > 0 && item.excerpt && sanitizeText(item.excerpt, limit)) || null;
}

/** The stored story, if the feed still says the same about it. Feeds repeat most stories in every update. */
function unchangedStory({ item, feed }: PipelineItem, recentByUrl: ReadonlyMap<string, Story>, now: Date): Story | null {
  const url = sanitizeUrl(item.url);
  const known = url ? recentByUrl.get(`${feed.sourceId}\0${canonicalizeUrl(url)}`) : undefined;
  if (!known?.scores || !known.clusterId || (known.lifecycle !== "active" && known.lifecycle !== "ingested")) return null;
  const published = parseTimestamp(item.publishedAt, now);
  const updated = parseTimestamp(item.updatedAt, now);
  if (published.clockSkew || updated.clockSkew || updated.iso !== (known.updatedAt ?? null)) return null;
  if (computeContentHash(sanitizeText(item.title, 500), cleanExcerpt(item, feed), published.iso) !== known.contentHash) return null;
  return { ...known, rawHash: item.rawHash ?? known.rawHash ?? null, duplicateOf: null };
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

  const { limit } = excerptLimit(feed);
  const excerpt = cleanExcerpt(item, feed);

  const pub = parseTimestamp(item.publishedAt, now);
  const upd = parseTimestamp(item.updatedAt, now);
  const publishedAt = pub.iso;
  const updatedAt = upd.iso;
  const clockSkewSuspected = pub.clockSkew || upd.clockSkew;
  const guid = item.guid ? sanitizeText(item.guid, 200) || null : null;
  const author = item.author ? sanitizeText(item.author, 120) || null : null;
  const declaredRaw = (item.language || feed.language || publisher?.language || "en").toLowerCase();
  const declared = /^[a-z]{2}(-[a-z0-9]+)*$/.test(declaredRaw) ? declaredRaw : "en";
  // Per-article language detection on headline + excerpt (PRJ-5694); low-confidence/mixed results are flagged.
  const lang = detectLanguage(`${title} ${excerpt ?? ""}`, declared);
  const language = /^[a-z]{2}(-[a-z0-9]+)*$/.test(lang.language) ? lang.language : declared;
  const republicationSuspected =
    (publishedAt && updatedAt ? Date.parse(updatedAt) - Date.parse(publishedAt) > 7 * 86400_000 : false) || (!publishedAt && Boolean(updatedAt || guid));
  const republicationReason = !publishedAt && (updatedAt || guid) ? "missing_published_at" : republicationSuspected ? "updated_after_publication" : null;
  const picture = readPicture(item.image?.url, now);
  const provenance = {
    version: "provenance-v1",
    rule: "earliest_credible_published_at; clock-skew > now+2d quarantined; republication flagged separately",
    earliestCrediblePublishedAt: publishedAt,
    republicationSuspected,
    republicationReason,
    clockSkewSuspected,
    ...(picture ? { picture } : {}),
  };
  // Multi-label topics with confidence/evidence (PRJ-5687); legacy topics = top 2 labels.
  const topicsOf: TopicInput = { url: canonicalUrl, title, excerpt, categories: item.categories ?? [] };
  const topicClass = opts.topicsFor?.(topicsOf) ?? classifyTopicInput(topicsOf);
  const topics = topicClass.labels.slice(0, 2).map((l) => l.topic);
  // Named entities with spans/types/confidence (PRJ-5688) and headline/body sentiment divergence (PRJ-5680).
  const ner = extractNamedEntities(title, excerpt);
  const sentiment = computeSentimentDivergence(title, excerpt);
  // UK calendar hooks (PRJ-5796) and relatability personas + absurdity subscale (PRJ-5758).
  const ukCalendarHooks = identifyUkCalendarHooks(title, excerpt);
  const personas = computePersonas(title, excerpt);
  // Numeric claim normalisation with original spans + vague quantifiers (PRJ-5653).
  const numericClaims = extractNumericClaims(title, excerpt);
  // Fandom relevance: community size/cadence, deep-cut vs surface, spoiler/canon flags (PRJ-5802).
  const ageHours = publishedAt ? Math.max(0, (now.getTime() - Date.parse(publishedAt)) / 3600_000) : 24;
  const freshnessEst = ageHours <= 6 ? 90 : ageHours <= 24 ? 70 : ageHours <= 72 ? 45 : 25;
  const fandom = computeFandomRelevance({ title, excerpt, freshness: freshnessEst });
  // Visual potential + structure/format-fit scores on every headline (PRJ-5762..5769).
  const visual = computeVisualPotential({ title, excerpt, topics, now });
  // Satire/parody classification (PRJ-5674) and syndication/wire-copy attribution (PRJ-5619).
  const satire = detectSatire({
    title,
    excerpt,
    sourceId: feed.sourceId,
    sourceName: publisher?.name ?? feed.sourceId,
    feedId: feed.id,
    url: canonicalUrl,
    publisherName: publisher?.name ?? null,
  });
  const syndication = detectSyndication({
    title,
    excerpt,
    author,
    sourceId: feed.sourceId,
    sourceName: publisher?.name ?? feed.sourceId,
    url: canonicalUrl,
  });
  // Publisher country vs story location (PRJ-5596); UK relevance with evidence (PRJ-5795).
  const geo = geoTagFor({ title, excerpt, publisher, feed });
  const ukRelevance = computeUkRelevance(title, excerpt);
  // Original-language provenance + quote-with-care flag (PRJ-5697); no machine translation happens in v1.
  const langBase = language.split("-")[0];
  const translated = langBase !== "en";
  const translation = {
    originalHeadline: title,
    originalLanguage: language,
    targetLanguage: "en",
    translated,
    translationStatus: (translated ? "original_preserved" : "not_translated") as "original_preserved" | "not_translated",
    modelVersion: "none-v1",
    method: translated ? "original_language_preserved_no_machine_translation" : "source_language_english",
    quoteWithCare: translated,
    quoteVerification: (translated ? "unverified_translation" : "verbatim_source_language") as "unverified_translation" | "verbatim_source_language",
  };
  // Publisher ownership resolved from the dated graph with provenance (PRJ-5707); deterministic on re-ingest.
  const ownership = inferOwnershipGroup({
    sourceId: feed.sourceId,
    sourceName: publisher?.name ?? feed.sourceId,
    publisherOwnership: publisher?.ownership ?? null,
    at: now,
  });
  // Stable identity: prefer source-scoped GUID over URL so URL changes/tracking variants keep the same story id (PRJ-5590).
  const dedupeKeys = buildDedupeKeys({ sourceId: feed.sourceId, guid, canonicalUrl, title, publishedAt });
  const id = idFromHash("st", `${feed.sourceId}|${dedupeKeys.guid ?? dedupeKeys.url}`, 16);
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
    dedupeKeys,
    author,
    publishedAt,
    fetchedAt: now.toISOString(),
    updatedAt,
    language,
    languageConfidence: lang.confidence,
    languageLowConfidence: lang.lowConfidence,
    languageMethod: lang.method,
    firstSeenAt: now.toISOString(),
    lastSeenAt: now.toISOString(),
    provenance,
    geo,
    translation,
    ukRelevance,
    satire,
    syndication,
    ukCalendarHooks,
    personas,
    numericClaims,
    fandom,
    visual,
    ownership,
    rawHash: item.rawHash ?? null,
    topics,
    topicLabels: { version: topicClass.version, labels: topicClass.labels },
    sentiment,
    entities: ner.entities,
    rights: {
      licenceStatus: feed.licenceStatus,
      excerptLimit: limit,
      imageRights: feed.imageRights,
      attributionText: feed.attributionText ?? publisher?.attributionText,
      paywall: feed.paywall,
      // Kept only when the registry records cleared rights; publisher image URLs are dropped here.
      ...(item.image?.usableInMemes && isUsableImageRights(feed.imageRights)
        ? { image: { url: item.image.url, rights: feed.imageRights, altText: item.image.altText ?? null } }
        : {}),
    },
    contentHash,
    simhash,
    clusterId: null,
    duplicateOf: null,
    // Impossible future timestamps are quarantined and flagged, never ranked as breaking (PRJ-5623).
    lifecycle: clockSkewSuspected ? "quarantined" : "active",
  };
}

export interface PipelineOptions {
  now?: Date;
  publishers?: Publisher[];
  feeds?: Feed[];
  dedupe?: DedupeOptions;
  cluster?: Partial<ClusterOptions>;
  /**
   * Stories from earlier updates that new ones may belong with. They are compared against but not returned; groups that
   * gain a story are returned whole (PRJ-6079).
   */
  recent?: Story[];
  scorer?: Scorer;
  topicsFor?: NormalizeOptions["topicsFor"];
}

export interface PipelineResult {
  stories: Story[];
  clusters: StoryCluster[];
  duplicateGroups: DedupeGroup[];
  normalizationRejected: number;
  /** Items whose code path threw. They are left out so one bad headline cannot stop the update for every outlet (PRJ-6068). */
  failed: PipelineFailure[];
  /** Stories published with old or missing scores because scoring failed. */
  scoresStale: number;
}

export interface PipelineFailure {
  feedId: string;
  sourceId: string;
  url: string;
  errorClass: string;
  errorMessage: string;
}

export function runPipeline(items: PipelineItem[], opts: PipelineOptions = {}): PipelineResult {
  const now = opts.now ?? new Date();
  const normalized: Story[] = [];
  let rejected = 0;
  const failed: PipelineFailure[] = [];
  // A story seen in an earlier update keeps its id and its group.
  const recentById = new Map((opts.recent ?? []).map((s) => [s.id, s]));
  const recentByUrl = new Map((opts.recent ?? []).map((s) => [`${s.sourceId}\0${s.canonicalUrl}`, s]));
  const reused = new Set<string>();
  // Stories whose scores are out of date are scored again, whether or not a feed repeats them.
  // Unscored ones go first: there are few, and they cannot be ranked. Then a risk score that today's rules would change, because it decides what may become a meme.
  const live = (opts.recent ?? []).filter((s) => s.lifecycle === "active" || s.lifecycle === "ingested");
  const riskMoved = live.filter((s) => s.scores && s.scores.risk.score !== computeRisk(s.title, s.excerpt).score);
  const rescore = new Set([...live.filter((s) => !s.scores && !s.duplicateOf), ...riskMoved, ...live.filter((s) => s.scores && scoreStaleness(s.scores))].slice(0, RESCORES_PER_UPDATE).map((s) => s.id));
  for (const it of items) {
    let s: Story | null;
    try {
      s = unchangedStory(it, recentByUrl, now);
      if (s && !rescore.has(s.id)) reused.add(s.id);
      if (!s) s = normalizeArticle(it, { now, topicsFor: opts.topicsFor });
    } catch (err) {
      failed.push({ feedId: it.feed.id, sourceId: it.feed.sourceId, url: String(it.item?.url ?? "").slice(0, 500), errorClass: (err as Error)?.name ?? "Error", errorMessage: String((err as Error)?.message ?? err).slice(0, 300) });
      continue;
    }
    if (s) normalized.push(s);
    else rejected++;
  }
  for (const s of normalized) {
    const known = recentById.get(s.id) ?? recentByUrl.get(`${s.sourceId}\0${s.canonicalUrl}`);
    if (!known) continue;
    s.id = known.id;
  }
  for (const id of rescore) normalized.push({ ...recentById.get(id)!, duplicateOf: null });
  // De-duplicate identical IDs produced within the same batch (same URL from overlapping feeds/sources).
  const seenIds = new Set<string>();
  // One outlet's feeds can carry the same article. It is stored once, so it must be one story here too:
  // otherwise the unscored duplicate can be the copy that is kept.
  const seenUrls = new Set<string>();
  const unique = normalized.filter((s) => {
    const url = `${s.sourceId}\0${s.canonicalUrl}`;
    if (seenIds.has(s.id) || seenUrls.has(url)) return false;
    seenIds.add(s.id);
    seenUrls.add(url);
    return true;
  });

  const publishers = opts.publishers ?? [];
  const feeds = opts.feeds ?? [];
  const trustTierBySource: Record<string, number> = {};
  const ownershipTypeBySource: Record<string, string> = {};
  const publisherOwnershipBySource: Record<string, string> = {};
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
    publisherOwnershipBySource[p.id] = p.ownership;
    sourceNameBySource[p.id] = p.name;
  }

  const { stories: deduped, groups } = dedupeStories(unique, {
    trustTierBySource,
    ...(opts.dedupe ?? {}),
  });
  const incomingIds = new Set(deduped.map((s) => s.id));
  const earlier = (opts.recent ?? []).filter((s) => !incomingIds.has(s.id));
  const assigned = new Map<string, string>();
  for (const s of recentById.values()) if (s.clusterId) assigned.set(s.id, s.clusterId);
  const grouped = clusterStories([...earlier, ...deduped], {
    now,
    trustTierBySource,
    ownershipTypeBySource,
    sourceNameBySource,
    assigned,
    scorer: opts.scorer,
    previousScores: new Map((opts.recent ?? []).flatMap((s) => (s.scores ? [[s.id, s.scores] as const] : []))),
    changed: new Set(deduped.filter((s) => !reused.has(s.id) || (s.duplicateOf ?? null) !== (recentById.get(s.id)?.duplicateOf ?? null)).map((s) => s.id)),
    ...(opts.cluster ?? {}),
  });
  const stories = grouped.stories.filter((s) => incomingIds.has(s.id));
  const clusters = grouped.clusters;
  const groupIds = new Set(clusters.map((c) => c.id));
  /** This update's stories, plus earlier ones that share a group with them. */
  const inPlay = grouped.stories.filter((s) => incomingIds.has(s.id) || (s.clusterId && groupIds.has(s.clusterId)));
  // Syndication/wire-copy groups spanning duplicate stories; each group counts once for corroboration (PRJ-5619).
  const syndicationGroups = buildSyndicationGroups({ stories: inPlay, duplicateGroups: groups });
  for (const cluster of clusters) {
    const relatedIds = new Set(cluster.articleIds);
    let changed = true;
    while (changed) {
      changed = false;
      for (const s of inPlay) {
        if (s.duplicateOf && relatedIds.has(s.duplicateOf) && !relatedIds.has(s.id)) {
          relatedIds.add(s.id);
          changed = true;
        }
      }
    }
    const related = inPlay.filter((s) => relatedIds.has(s.id));
    const groupsForCluster = syndicationGroups.filter((g) => g.memberStoryIds.some((id) => relatedIds.has(id)));
    const corr = computeCorroborationCredits(related, groupsForCluster);
    cluster.syndicationGroups = groupsForCluster;
    cluster.corroborationCredits = corr.credits;
    // Syndication relationships (agency -> member outlets) exposed on the cluster (PRJ-5707).
    cluster.syndicationGraph = buildSyndicationGraph(groupsForCluster);
    // Independent corroboration over dated ownership graph + syndication groups + near-identical copy detection (PRJ-5664, PRJ-5707).
    try {
      cluster.corroboration = buildIndependentCorroboration(related, groupsForCluster, { sourceNameBySource, publisherOwnershipBySource });
    } catch {
      // Enrichment failure must never block ingestion: leave corroboration absent so headline-only ranking still works.
      cluster.corroboration = undefined;
    }
  }
  // Corpus novelty per story vs recent batch headlines (PRJ-5778) and new-angle vs rehashed per cluster (PRJ-5779).
  for (const s of stories) {
    if (reused.has(s.id)) continue;
    const corpus = stories.filter((o) => o.id !== s.id).slice(0, 80).map((o) => ({ title: o.title, excerpt: o.excerpt }));
    s.novelty = scoreCorpusNovelty({
      title: s.title,
      excerpt: s.excerpt,
      corpus,
      now,
      topics: s.topics,
      velocity: s.scores?.virality.score ?? 30,
      publishedAt: s.publishedAt ?? s.fetchedAt,
      updatedAt: s.updatedAt ?? null,
    });
  }
  for (const cluster of clusters) {
    const rep = inPlay.find((s) => s.id === cluster.representativeArticleId) ?? stories[0];
    if (!rep) continue;
    const recentCoverage = stories
      .filter((s) => !cluster.articleIds.includes(s.id))
      .slice(0, 60)
      .map((s) => ({ title: s.title, excerpt: s.excerpt, sourceId: s.sourceId, publishedAt: s.publishedAt ?? null }));
    cluster.angleNovelty = classifyAngleNovelty({ story: { title: rep.title, excerpt: rep.excerpt }, recentCoverage, now });
  }
  return { stories, clusters, duplicateGroups: groups, normalizationRejected: rejected, failed, scoresStale: stories.filter((s) => s.scores?.stale).length };
}
