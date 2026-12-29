import type { FeedItem } from "@biaslens/shared";
import { FetchError, SafeFetcher, checkSafeUrl } from "./http";
import { RobotsManager } from "./robots";
import { parseNewsSitemap, parseSitemapIndexEntries } from "./sitemap";

/**
 * Incremental sitemap adapter (PRJ-6071): conditional GET on the index, lastmod short-circuit
 * for unchanged child sitemaps, per-source/run caps, stale URL skip, article dedupe and lineage.
 */
export const INCREMENTAL_SITEMAP_VERSION = "incremental-sitemap-v1";
export const INCREMENTAL_SITEMAP_DEFAULTS = { maxChildren: 20, maxDocuments: 25, maxTotalItems: 500, staleAfterHours: 72 } as const;

export interface IncrementalSitemapState {
  etag?: string | null;
  lastModified?: string | null;
  /** Child sitemap URL -> last successfully processed lastmod (or fetched watermark). */
  childLastmod?: Record<string, string>;
  /** Canonical article URLs already seen (bounded by caller). */
  seenUrls?: string[];
}

export interface SitemapLineage {
  sourceId: string;
  runId: string;
  sitemapUrl: string;
  childLastmod: string | null;
  itemLastmod: string | null;
  extractedVia: "sitemap";
}

export type SitemapFeedItem = FeedItem & { lineage: SitemapLineage };

export interface IncrementalSitemapOptions {
  sourceId: string;
  runId?: string;
  state?: IncrementalSitemapState;
  /** Hard caps for one run. */
  maxChildren?: number;
  maxDocuments?: number;
  maxTotalItems?: number;
  staleAfterHours?: number;
  /** URLs already stored as articles (dedupe against the article table). */
  existingUrls?: string[];
  /** Article-headline HTML extraction is queued only where this returns true. */
  htmlExtractionPermittedFor?: (url: string) => boolean;
  robots?: RobotsManager;
  respectRobots?: boolean;
  now?: () => number;
}

export interface IncrementalSitemapStats {
  rootStatus: "ok" | "not_modified" | "error";
  childrenDiscovered: number;
  childrenSkippedUnchanged: number;
  childrenSkippedByCap: number;
  childrenSkippedRobots: number;
  childDocsFetched: number;
  childErrors: number;
  items: number;
  staleSkipped: number;
  duplicates: number;
  extractionQueued: number;
  extractionNotPermitted: number;
  capReached: boolean;
  lineageRecords: number;
}

export interface IncrementalSitemapResult {
  version: string;
  sourceId: string;
  runId: string;
  indexUrl: string;
  items: SitemapFeedItem[];
  extractionQueue: { url: string; lineage: SitemapLineage }[];
  stats: IncrementalSitemapStats;
  state: IncrementalSitemapState;
  errors: { url: string; code: string; message: string }[];
  skipped: { url: string; reason: string }[];
}

function clamp(v: number | undefined, fallback: number, min: number, max: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function errInfo(url: string, err: unknown) {
  const e = err as { code?: string; message?: string };
  return { url, code: e?.code ?? (err instanceof FetchError ? err.code : "ERROR"), message: e?.message ?? "Unknown error" };
}

function ms(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
}

export async function crawlSitemapIncremental(
  fetcher: SafeFetcher,
  indexUrl: string,
  opts: IncrementalSitemapOptions,
): Promise<IncrementalSitemapResult> {
  const now = opts.now ?? (() => Date.now());
  const nowMs = now();
  const maxChildren = clamp(opts.maxChildren, INCREMENTAL_SITEMAP_DEFAULTS.maxChildren, 1, 100);
  const maxDocuments = clamp(opts.maxDocuments, INCREMENTAL_SITEMAP_DEFAULTS.maxDocuments, 1, 100);
  const maxTotalItems = clamp(opts.maxTotalItems, INCREMENTAL_SITEMAP_DEFAULTS.maxTotalItems, 1, 2000);
  const staleAfterMs = clamp(opts.staleAfterHours ?? INCREMENTAL_SITEMAP_DEFAULTS.staleAfterHours, INCREMENTAL_SITEMAP_DEFAULTS.staleAfterHours, 1, 24 * 30) * 3600_000;
  const runId = opts.runId ?? `sitemap_${nowMs}`;
  const respectRobots = opts.respectRobots !== false;
  const robots = opts.robots ?? new RobotsManager(fetcher, { now });
  const safe = checkSafeUrl(indexUrl);
  if (safe) throw new FetchError(safe.startsWith("INVALID") ? "INVALID_URL" : "BLOCKED_URL", `Unsafe URL rejected: ${safe}`);

  const prevState = opts.state ?? {};
  const nextState: IncrementalSitemapState = {
    etag: prevState.etag ?? null,
    lastModified: prevState.lastModified ?? null,
    childLastmod: { ...(prevState.childLastmod ?? {}) },
    seenUrls: [...new Set([...(prevState.seenUrls ?? []), ...(opts.existingUrls ?? [])])],
  };
  const seen = new Set(nextState.seenUrls);
  const items: SitemapFeedItem[] = [];
  const extractionQueue: { url: string; lineage: SitemapLineage }[] = [];
  const errors: { url: string; code: string; message: string }[] = [];
  const skipped: { url: string; reason: string }[] = [];
  const stats: IncrementalSitemapStats = {
    rootStatus: "ok",
    childrenDiscovered: 0,
    childrenSkippedUnchanged: 0,
    childrenSkippedByCap: 0,
    childrenSkippedRobots: 0,
    childDocsFetched: 0,
    childErrors: 0,
    items: 0,
    staleSkipped: 0,
    duplicates: 0,
    extractionQueued: 0,
    extractionNotPermitted: 0,
    capReached: false,
    lineageRecords: 0,
  };

  if (!respectRobots || (await robots.check(indexUrl)).allowed) {
    // Fetch index with conditional GET; state etag/lastModified allow a cheap 304 run.
    let rootBody: string | null = null;
    try {
      const root = await fetcher.fetchText(indexUrl, {
        etag: prevState.etag,
        lastModified: prevState.lastModified,
        accept: "application/xml, text/xml;q=0.9, */*;q=0.1",
        allowedContentTypes: ["application/xml", "text/xml", "application/rss+xml", "text/plain"],
      });
      if (root.notModified) {
        stats.rootStatus = "not_modified";
        return { version: INCREMENTAL_SITEMAP_VERSION, sourceId: opts.sourceId, runId, indexUrl, items, extractionQueue, stats, state: nextState, errors, skipped };
      }
      rootBody = root.body;
      nextState.etag = root.etag ?? null;
      nextState.lastModified = root.lastModified ?? null;
    } catch (err) {
      stats.rootStatus = "error";
      errors.push(errInfo(indexUrl, err));
      return { version: INCREMENTAL_SITEMAP_VERSION, sourceId: opts.sourceId, runId, indexUrl, items, extractionQueue, stats, state: nextState, errors, skipped };
    }

    const consumeSitemap = (body: string, sitemapUrl: string, childLastmod: string | null) => {
      const parsed = parseNewsSitemap(body, sitemapUrl, { maxItems: Math.max(1, maxTotalItems - items.length), fallbackSlugTitle: false });
      for (const item of parsed) {
        if (items.length >= maxTotalItems) {
          stats.capReached = true;
          break;
        }
        const published = ms(item.publishedAt);
        if (published !== null && nowMs - published > staleAfterMs) {
          stats.staleSkipped++;
          skipped.push({ url: item.url, reason: "stale" });
          continue;
        }
        if (seen.has(item.url)) {
          stats.duplicates++;
          skipped.push({ url: item.url, reason: "duplicate" });
          continue;
        }
        seen.add(item.url);
        const lineage: SitemapLineage = {
          sourceId: opts.sourceId,
          runId,
          sitemapUrl,
          childLastmod,
          itemLastmod: item.publishedAt ?? item.updatedAt ?? null,
          extractedVia: "sitemap",
        };
        items.push({ ...item, lineage });
        stats.lineageRecords++;
        if (opts.htmlExtractionPermittedFor?.(item.url)) {
          extractionQueue.push({ url: item.url, lineage });
          stats.extractionQueued++;
        } else {
          stats.extractionNotPermitted++;
        }
      }
    };

    try {
      const entries = /<(?:[a-z0-9_-]+:)?sitemapindex[\s>]/i.test(rootBody) ? parseSitemapIndexEntries(rootBody, indexUrl) : [];
      if (entries.length === 0) {
        // A direct urlset is handled as a single sitemap document.
        stats.childDocsFetched = 1;
        consumeSitemap(rootBody, indexUrl, null);
      } else {
        stats.childrenDiscovered = entries.length;
        let childrenProcessed = 0;
        for (const entry of entries) {
          if (stats.childDocsFetched >= maxDocuments) {
            stats.capReached = true;
            skipped.push({ url: entry.loc, reason: "max_documents_cap" });
            continue;
          }
          if (childrenProcessed >= maxChildren) {
            stats.childrenSkippedByCap++;
            stats.capReached = true;
            skipped.push({ url: entry.loc, reason: "max_children_cap" });
            continue;
          }
          const prevLastmod = nextState.childLastmod?.[entry.loc];
          const entryMs = ms(entry.lastmod);
          const prevMs = ms(prevLastmod);
          if (entryMs !== null && prevMs !== null && entryMs <= prevMs) {
            stats.childrenSkippedUnchanged++;
            skipped.push({ url: entry.loc, reason: "unchanged_lastmod" });
            continue;
          }
          if (respectRobots) {
            const check = await robots.check(entry.loc);
            if (!check.allowed) {
              stats.childrenSkippedRobots++;
              skipped.push({ url: entry.loc, reason: check.reason ?? "robots_disallowed" });
              continue;
            }
          }
          childrenProcessed++;
          stats.childDocsFetched++;
          try {
            const res = await fetcher.fetchText(entry.loc, {
              accept: "application/xml, text/xml;q=0.9, */*;q=0.1",
              allowedContentTypes: ["application/xml", "text/xml", "application/rss+xml", "text/plain"],
            });
            consumeSitemap(res.body, entry.loc, entry.lastmod);
            nextState.childLastmod![entry.loc] = entry.lastmod ?? new Date(nowMs).toISOString();
          } catch (err) {
            stats.childErrors++;
            errors.push(errInfo(entry.loc, err));
          }
        }
      }
    } catch (err) {
      stats.rootStatus = "error";
      errors.push(errInfo(indexUrl, err));
    }
  } else {
    stats.childrenSkippedRobots++;
    skipped.push({ url: indexUrl, reason: "robots_disallowed" });
  }

  stats.items = items.length;
  stats.extractionQueued = extractionQueue.length;
  nextState.seenUrls = [...seen];
  return { version: INCREMENTAL_SITEMAP_VERSION, sourceId: opts.sourceId, runId, indexUrl, items, extractionQueue, stats, state: nextState, errors, skipped };
}
