import type { Feed, FeedItem, Publisher, SourceRegistry } from "@biaslens/shared";
import { FetchError, SafeFetcher, type FetchedText, type RedirectHop } from "./http";
import { canonicaliseFeedUrl, redactUrlSecrets, summariseFeedUrlRedirect } from "./feedUrl";
import { RobotsManager } from "./robots";
import { parseFeedXml } from "./rss";
import { parseJsonFeed } from "./jsonfeed";
import { parseNewsSitemap } from "./sitemap";
import { crawlSitemapIndex } from "./sitemapCrawler";
import { buildGdeltUrl, parseGdeltResponse } from "./gdelt";
import { buildGuardianUrl, parseGuardianResponse } from "./guardian";

export interface FeedFetchState {
  etag?: string | null;
  lastModified?: string | null;
}

export interface FeedFetchResult {
  feedId: string;
  sourceId: string;
  status: "ok" | "not_modified" | "skipped_no_key" | "disabled" | "robots_disallowed" | "unsupported" | "error";
  items: FeedItem[];
  etag?: string | null;
  lastModified?: string | null;
  httpStatus?: number;
  errorClass?: string;
  errorMessage?: string;
  fetchedAt: string;
  latencyMs?: number;
  robotsReason?: string;
  /** Raw response body captured for the content-addressed R2 archive (PRJ-6089); never persisted in feed state. */
  rawBody?: string;
  rawContentType?: string | null;
  /** Feed URL canonicalisation + redirect tracking (PRJ-5505); secrets redacted. */
  requestedUrl?: string;
  finalUrl?: string;
  canonicalFinalUrl?: string;
  redirectChain?: RedirectHop[];
  redirectCount?: number;
  urlChanged?: boolean;
  urlUpdateRecommended?: boolean;
  urlCanonicalChanged?: boolean;
  /** Estimated item velocity from this poll, normalised to items/hour (PRJ-5507). */
  itemsPerHour?: number;
}

export interface FetchFeedOptions {
  env?: Record<string, string | undefined>;
  state?: FeedFetchState;
  robots?: RobotsManager;
  now?: () => number;
  respectRobots?: boolean;
}

const XML_TYPES = ["application/rss+xml", "application/atom+xml", "application/xml", "text/xml", "application/rdf+xml", "text/plain"];
const JSON_TYPES = ["application/json", "application/feed+json", "text/json", "text/plain"];

/** Attach feed-level image rights to extracted image metadata; publisher images default unusable (PRJ-5597). */
export function applyImageRights(items: FeedItem[], feed: Feed): FeedItem[] {
  const usable = feed.imageRights === "licensed" || feed.imageRights === "owned" || feed.imageRights === "cc0";
  return items.map((it) => (it.image ? { ...it, image: { ...it.image, rights: feed.imageRights, usableInMemes: usable } } : it));
}

/** Hard excerpt cap and image rights for whatever a feed returned. */
function withinRights(items: FeedItem[], feed: Feed): FeedItem[] {
  const cap = Math.min(feed.excerptLimit ?? 280, 280);
  const noExcerpt = feed.licenceStatus === "metadata_only" || feed.licenceStatus === "licensed_wire";
  return applyImageRights(items.map((it) => ({ ...it, excerpt: noExcerpt || !it.excerpt ? null : it.excerpt.slice(0, feed.paywall ? Math.min(cap, 160) : cap) })), feed);
}

const SITEMAP_INDEX = /<(?:[a-z0-9_-]+:)?sitemapindex[\s>]/i;

/**
 * Read a kept copy of a feed as if it had just been fetched (PRJ-6083). Null when the copy alone is not enough: a
 * sitemap index only lists other files, which are not kept.
 */
export function parseStoredFeed(feed: Feed, body: string): FeedItem[] | null {
  switch (feed.kind) {
    case "rss":
    case "atom":
      return withinRights(parseFeedXml(body, feed.url), feed);
    case "json":
      return withinRights(parseJsonFeed(body, feed.url), feed);
    case "sitemap":
      return SITEMAP_INDEX.test(body) ? null : withinRights(parseNewsSitemap(body, feed.url), feed);
    case "gdelt":
      return withinRights(parseGdeltResponse(body), feed);
    case "guardian":
      return withinRights(parseGuardianResponse(body).items, feed);
    default:
      return null;
  }
}

/** Fetch and parse one feed via its registered kind (PRJ-6070, 5516, 5519). */
export async function fetchFeed(
  feed: Feed,
  publisher: Publisher | undefined,
  fetcher: SafeFetcher,
  opts: FetchFeedOptions = {},
): Promise<FeedFetchResult> {
  const now = opts.now ?? (() => Date.now());
  const started = now();
  const base: FeedFetchResult = { feedId: feed.id, sourceId: feed.sourceId, status: "ok", items: [], fetchedAt: new Date(started).toISOString() };
  if (!feed.enabled) {
    return { ...base, status: "disabled" };
  }
  const env = opts.env ?? {};
  if (feed.requiresKey && feed.keyEnv && !env[feed.keyEnv]) {
    return { ...base, status: "skipped_no_key" };
  }
  const robots = opts.robots ?? new RobotsManager(fetcher, { now });
  const respectRobots = opts.respectRobots ?? (feed.kind === "rss" || feed.kind === "atom" || feed.kind === "json" || feed.kind === "sitemap");

  const urlMetaFor = (res: FetchedText, direct: boolean) => {
    const requestedUrl = redactUrlSecrets(direct ? feed.url : res.requestedUrl);
    const finalUrl = redactUrlSecrets(res.finalUrl);
    const redirectChain: RedirectHop[] = (res.redirectChain ?? []).map((h) => ({ from: redactUrlSecrets(h.from), to: redactUrlSecrets(h.to), status: h.status }));
    const canonicalFinalUrl = canonicaliseFeedUrl(finalUrl).canonicalUrl;
    if (direct) {
      const summary = summariseFeedUrlRedirect({ requestedUrl, finalUrl, redirectChain });
      return {
        requestedUrl,
        finalUrl,
        canonicalFinalUrl,
        redirectChain,
        redirectCount: summary.redirectCount,
        urlChanged: summary.redirected,
        urlUpdateRecommended: summary.updateRecommended,
        urlCanonicalChanged: summary.requestCanonicalChanged,
      };
    }
    // Derived API URLs (Guardian/GDELT) add query params/keys not present in the registry URL:
    // track only real redirect hops and never recommend replacing the registry URL with an API URL.
    return {
      requestedUrl: redactUrlSecrets(feed.url),
      finalUrl,
      canonicalFinalUrl: canonicaliseFeedUrl(redactUrlSecrets(feed.url)).canonicalUrl,
      redirectChain,
      redirectCount: redirectChain.length,
      urlChanged: redirectChain.length > 0,
      urlUpdateRecommended: false,
      urlCanonicalChanged: canonicaliseFeedUrl(feed.url).changed,
    };
  };

  try {
    if (respectRobots) {
      const check = await robots.check(feed.url);
      if (!check.allowed) {
        // Still not read, but recorded as a failure: a feed we cannot check must not look like one we have not tried.
        if (check.unavailable) return { ...base, status: "error", errorClass: "ROBOTS_UNAVAILABLE", errorMessage: check.reason, robotsReason: check.reason, latencyMs: now() - started };
        return { ...base, status: "robots_disallowed", errorClass: "ROBOTS_DISALLOWED", robotsReason: check.reason ?? "disallowed" };
      }
    }
    const cond = opts.state ?? {};
    let res: FetchedText;
    let items: FeedItem[] = [];
    let lastResponse: FetchedText | null = null;

    if (feed.kind === "rss" || feed.kind === "atom") {
      res = await fetcher.fetchText(feed.url, {
        etag: cond.etag,
        lastModified: cond.lastModified,
        accept: "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.1",
        allowedContentTypes: XML_TYPES,
      });
      if (res.notModified) {
        return { ...base, ...urlMetaFor(res, true), status: "not_modified", etag: res.etag, lastModified: res.lastModified, httpStatus: res.status, latencyMs: now() - started };
      }
      lastResponse = res;
      items = parseFeedXml(res.body, res.url || feed.url);
    } else if (feed.kind === "json") {
      res = await fetcher.fetchText(feed.url, {
        etag: cond.etag,
        lastModified: cond.lastModified,
        accept: "application/feed+json, application/json;q=0.9, */*;q=0.1",
        allowedContentTypes: JSON_TYPES,
      });
      if (res.notModified) {
        return { ...base, ...urlMetaFor(res, true), status: "not_modified", etag: res.etag, lastModified: res.lastModified, httpStatus: res.status, latencyMs: now() - started };
      }
      lastResponse = res;
      items = parseJsonFeed(res.body, res.url || feed.url);
    } else if (feed.kind === "sitemap") {
      res = await fetcher.fetchText(feed.url, {
        etag: cond.etag,
        lastModified: cond.lastModified,
        accept: "application/xml, text/xml;q=0.9, */*;q=0.1",
        allowedContentTypes: XML_TYPES,
      });
      if (res.notModified) {
        return { ...base, ...urlMetaFor(res, true), status: "not_modified", etag: res.etag, lastModified: res.lastModified, httpStatus: res.status, latencyMs: now() - started };
      }
      lastResponse = res;
      if (SITEMAP_INDEX.test(res.body)) {
        const crawled = await crawlSitemapIndex(fetcher, res.finalUrl || res.url || feed.url, {
          initialBody: res.body,
          initialFinalUrl: res.finalUrl || res.url || feed.url,
          maxChildren: 10,
          maxDepth: 2,
          maxDocuments: 12,
          maxTotalItems: 200,
          respectRobots,
          robots,
          ...(opts.now ? { now: opts.now } : {}),
        });
        items = crawled.items;
      } else {
        items = parseNewsSitemap(res.body, res.url || feed.url);
      }
    } else if (feed.kind === "gdelt") {
      const url = buildGdeltUrl(feed.url, { query: feed.query ?? "politics OR business OR technology OR sport", maxRecords: 50, timespan: "1d" });
      res = await fetcher.fetchText(url, {
        etag: cond.etag,
        lastModified: cond.lastModified,
        accept: "application/json, text/plain;q=0.5",
        allowedContentTypes: JSON_TYPES,
      });
      if (res.notModified) {
        return { ...base, ...urlMetaFor(res, false), status: "not_modified", etag: res.etag, lastModified: res.lastModified, httpStatus: res.status, latencyMs: now() - started };
      }
      lastResponse = res;
      items = parseGdeltResponse(res.body);
    } else if (feed.kind === "guardian") {
      const key = feed.keyEnv ? env[feed.keyEnv] : undefined;
      if (!key) return { ...base, status: "skipped_no_key" };
      const url = buildGuardianUrl(feed.url, { query: feed.query, apiKey: key, pageSize: 30 });
      res = await fetcher.fetchText(url, {
        etag: cond.etag,
        lastModified: cond.lastModified,
        accept: "application/json",
        allowedContentTypes: JSON_TYPES,
      });
      if (res.notModified) {
        return { ...base, ...urlMetaFor(res, false), status: "not_modified", etag: res.etag, lastModified: res.lastModified, httpStatus: res.status, latencyMs: now() - started };
      }
      lastResponse = res;
      items = parseGuardianResponse(res.body).items;
    } else {
      return { ...base, status: "unsupported" };
    }

    const directUrlKind = feed.kind === "rss" || feed.kind === "atom" || feed.kind === "json" || feed.kind === "sitemap";
    return {
      ...base,
      ...urlMetaFor(res, directUrlKind),
      status: "ok",
      items: withinRights(items, feed),
      itemsPerHour: Math.round((items.length * (60 / Math.max(1, feed.cadenceMinutes))) * 100) / 100,
      etag: res.etag ?? null,
      lastModified: res.lastModified ?? null,
      httpStatus: res.status,
      latencyMs: now() - started,
      ...(lastResponse ? { rawBody: lastResponse.body, rawContentType: lastResponse.contentType ?? null } : {}),
    };
  } catch (err) {
    if (err instanceof FetchError) {
      return {
        ...base,
        status: "error",
        errorClass: err.code,
        errorMessage: err.message,
        httpStatus: err.status,
        latencyMs: now() - started,
      };
    }
    const name = (err as Error)?.name ?? "Error";
    return {
      ...base,
      status: "error",
      errorClass: name === "FeedSecurityError" ? "FeedSecurityError" : "ParseError",
      errorMessage: (err as Error)?.message ?? "Unknown error",
      latencyMs: now() - started,
    };
  }
}

export interface FetchAllOptions extends FetchFeedOptions {
  /** Optional pre-existing conditional state by feed id. */
  states?: Record<string, FeedFetchState>;
  /** Max number of feeds fetched concurrently. */
  concurrency?: number;
}

export interface FetchAllResult {
  results: FeedFetchResult[];
  okCount: number;
  errorCount: number;
  skippedCount: number;
  items: { item: FeedItem; feed: Feed; publisher?: Publisher }[];
}

import { findPublisher } from "./registry";

export async function fetchAllFeeds(
  registry: SourceRegistry,
  fetcher: SafeFetcher,
  opts: FetchAllOptions = {},
): Promise<FetchAllResult> {
  const now = opts.now ?? (() => Date.now());
  const robots = opts.robots ?? new RobotsManager(fetcher, { now });
  const feeds = registry.feeds.filter((f) => f.enabled);
  const results: FeedFetchResult[] = [];
  const items: FetchAllResult["items"] = [];
  const concurrency = Math.max(1, Math.min(opts.concurrency ?? 2, 4));

  for (let i = 0; i < feeds.length; i += concurrency) {
    const batch = feeds.slice(i, i + concurrency);
    const batchResults = await Promise.all(
      batch.map((feed) =>
        fetchFeed(feed, findPublisher(registry, feed.sourceId), fetcher, {
          ...opts,
          robots,
          state: opts.states?.[feed.id] ?? opts.state,
        }),
      ),
    );
    for (let j = 0; j < batch.length; j++) {
      const feed = batch[j];
      const r = batchResults[j];
      results.push(r);
      if (r.status === "ok") {
        const publisher = findPublisher(registry, feed.sourceId);
        for (const item of r.items) items.push({ item, feed, publisher });
      }
    }
  }
  const okCount = results.filter((r) => r.status === "ok" || r.status === "not_modified").length;
  const errorCount = results.filter((r) => r.status === "error").length;
  const skippedCount = results.filter((r) => !["ok", "not_modified", "error"].includes(r.status)).length;
  return { results, okCount, errorCount, skippedCount, items };
}
