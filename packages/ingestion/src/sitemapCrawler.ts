import type { FeedItem } from "@biaslens/shared";
import { FetchError, SafeFetcher, checkSafeUrl } from "./http";
import { RobotsManager } from "./robots";
import { parseNewsSitemap, parseSitemapIndex } from "./sitemap";

export const SITEMAP_CRAWLER_VERSION = "sitemap-crawler-v1";
export const SITEMAP_DEFAULT_MAX_CHILDREN = 10;
export const SITEMAP_DEFAULT_MAX_DEPTH = 2;
export const SITEMAP_DEFAULT_MAX_DOCUMENTS = 15;
export const SITEMAP_DEFAULT_MAX_TOTAL_ITEMS = 1000;

export interface SitemapCrawlOptions {
  /** Maximum child sitemap URLs followed across the crawl (default 10, max 50). */
  maxChildren?: number;
  /** Maximum nested sitemap-index depth beyond the root index (default 2, max 3). */
  maxDepth?: number;
  /** Maximum total sitemap documents fetched including root index (default 15, max 50). */
  maxDocuments?: number;
  /** Maximum total FeedItems returned across all child sitemaps (default 1000, max 5000). */
  maxTotalItems?: number;
  /** Honour robots.txt on every fetched document (default true). */
  respectRobots?: boolean;
  robots?: RobotsManager;
  now?: () => number;
  /** Standard sitemaps without news:title use URL slug titles; default true. */
  fallbackSlugTitle?: boolean;
  /** Prefetched root index body/url (used by feed adapters to avoid a duplicate fetch). */
  initialBody?: string;
  initialFinalUrl?: string;
}

export interface SitemapCrawlError {
  url: string;
  code: string;
  message: string;
}

export interface SitemapCrawlSkip {
  url: string;
  reason: string;
}

export interface SitemapCrawlStats {
  documentsFetched: number;
  indexesFetched: number;
  sitemapsFetched: number;
  childrenDiscovered: number;
  childrenQueued: number;
  childrenSkippedByCap: number;
  items: number;
  duplicates: number;
  capReached: boolean;
}

export interface SitemapCrawlResult {
  version: string;
  indexUrl: string;
  items: FeedItem[];
  stats: SitemapCrawlStats;
  caps: { maxChildren: number; maxDepth: number; maxDocuments: number; maxTotalItems: number };
  errors: SitemapCrawlError[];
  skipped: SitemapCrawlSkip[];
}

const SITEMAP_INDEX_RX = /<(?:[a-z0-9_-]+:)?sitemapindex[\s>]/i;
const SITEMAP_TYPES = ["application/xml", "text/xml", "application/rss+xml", "application/atom+xml", "text/plain"];

function clampInt(v: number | undefined, fallback: number, min: number, max: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function errorInfo(url: string, err: unknown): SitemapCrawlError {
  const e = err as { code?: string; message?: string };
  return { url, code: e?.code ?? (err instanceof FetchError ? err.code : "ERROR"), message: e?.message ?? "Unknown error" };
}

/**
 * Crawl a standard/news sitemap index with hard caps (PRJ-5501):
 * - follows child sitemaps breadth-first, including nested indexes up to maxDepth;
 * - caps children, total fetched documents, depth and total items;
 * - dedupes items by GUID/URL across children;
 * - per-document fetch errors are isolated and reported, while unsafe URLs fail via SafeFetcher guards;
 * - honours robots.txt and passes through SafeFetcher DNS/SSRF/timeout/size protections.
 */
export async function crawlSitemapIndex(fetcher: SafeFetcher, indexUrl: string, opts: SitemapCrawlOptions = {}): Promise<SitemapCrawlResult> {
  const maxChildren = clampInt(opts.maxChildren, SITEMAP_DEFAULT_MAX_CHILDREN, 1, 50);
  const maxDepth = clampInt(opts.maxDepth, SITEMAP_DEFAULT_MAX_DEPTH, 0, 3);
  const maxDocuments = clampInt(opts.maxDocuments, SITEMAP_DEFAULT_MAX_DOCUMENTS, 1, 50);
  const maxTotalItems = clampInt(opts.maxTotalItems, SITEMAP_DEFAULT_MAX_TOTAL_ITEMS, 1, 5000);
  const respectRobots = opts.respectRobots !== false;
  const robots = opts.robots ?? new RobotsManager(fetcher, { now: opts.now });
  const fallbackSlugTitle = opts.fallbackSlugTitle !== false;

  const rootSafe = checkSafeUrl(indexUrl);
  if (rootSafe) throw new FetchError(rootSafe.startsWith("INVALID") ? "INVALID_URL" : "BLOCKED_URL", `Unsafe URL rejected: ${rootSafe}`);

  const queue: { url: string; depth: number; prefetched?: { body: string; finalUrl: string } }[] = [
    { url: opts.initialFinalUrl || indexUrl, depth: 0, ...(opts.initialBody !== undefined ? { prefetched: { body: opts.initialBody, finalUrl: opts.initialFinalUrl || indexUrl } } : {}) },
  ];
  const visited = new Set<string>([opts.initialFinalUrl || indexUrl]);
  const items: FeedItem[] = [];
  const seenItems = new Set<string>();
  const errors: SitemapCrawlError[] = [];
  const skipped: SitemapCrawlSkip[] = [];
  const stats: SitemapCrawlStats = {
    documentsFetched: 0,
    indexesFetched: 0,
    sitemapsFetched: 0,
    childrenDiscovered: 0,
    childrenQueued: 0,
    childrenSkippedByCap: 0,
    items: 0,
    duplicates: 0,
    capReached: false,
  };

  while (queue.length > 0 && items.length < maxTotalItems) {
    const current = queue.shift()!;
    if (stats.documentsFetched >= maxDocuments) {
      stats.capReached = true;
      skipped.push({ url: current.url, reason: "max_documents_cap" });
      continue;
    }
    if (!current.prefetched && respectRobots) {
      const check = await robots.check(current.url);
      if (!check.allowed) {
        skipped.push({ url: current.url, reason: check.reason ?? "robots_disallowed" });
        continue;
      }
    }
    let body: string;
    let finalUrl: string;
    if (current.prefetched) {
      body = current.prefetched.body;
      finalUrl = current.prefetched.finalUrl;
    } else {
      try {
        const res = await fetcher.fetchText(current.url, {
          accept: "application/xml, text/xml;q=0.9, application/rss+xml;q=0.5, application/atom+xml;q=0.5, text/plain;q=0.3",
          allowedContentTypes: SITEMAP_TYPES,
        });
        body = res.body;
        finalUrl = res.finalUrl || res.url || current.url;
      } catch (err) {
        errors.push(errorInfo(current.url, err));
        continue;
      }
    }
    stats.documentsFetched++;
    if (SITEMAP_INDEX_RX.test(body)) {
      stats.indexesFetched++;
      if (current.depth >= maxDepth) {
        skipped.push({ url: finalUrl, reason: "max_depth_cap" });
        stats.capReached = true;
        continue;
      }
      let children: string[] = [];
      try {
        children = parseSitemapIndex(body, finalUrl);
      } catch (err) {
        errors.push(errorInfo(finalUrl, err));
        continue;
      }
      stats.childrenDiscovered += children.length;
      for (const child of children) {
        if (visited.has(child)) continue;
        if (stats.childrenQueued >= maxChildren) {
          stats.childrenSkippedByCap++;
          stats.capReached = true;
          continue;
        }
        visited.add(child);
        queue.push({ url: child, depth: current.depth + 1 });
        stats.childrenQueued++;
      }
    } else {
      stats.sitemapsFetched++;
      try {
        const parsed = parseNewsSitemap(body, finalUrl, {
          maxItems: Math.max(1, maxTotalItems - items.length),
          fallbackSlugTitle,
        });
        for (const item of parsed) {
          if (items.length >= maxTotalItems) {
            stats.capReached = true;
            break;
          }
          const key = item.guid || item.url;
          if (seenItems.has(key)) {
            stats.duplicates++;
            continue;
          }
          seenItems.add(key);
          items.push(item);
        }
      } catch (err) {
        errors.push(errorInfo(finalUrl, err));
      }
    }
  }
  if (queue.length > 0) stats.capReached = true;
  stats.items = items.length;
  return {
    version: SITEMAP_CRAWLER_VERSION,
    indexUrl,
    items,
    stats,
    caps: { maxChildren, maxDepth, maxDocuments, maxTotalItems },
    errors,
    skipped,
  };
}
