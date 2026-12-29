# Standard sitemap index crawler with caps (PRJ-5501)

- **Version:** `sitemap-crawler-v1` (`packages/ingestion/src/sitemapCrawler.ts`; exported `crawlSitemapIndex`).
- **Purpose:** expand standard Google News sitemap indexes (`<sitemapindex>`) into news items safely and cheaply, including nested indexes, without unbounded crawling.

## Caps and defaults

| Option | Default | Hard cap | Behaviour |
| --- | ---: | ---: | --- |
| `maxChildren` | 10 | 50 | Maximum child sitemap URLs queued across the crawl; extras skipped (`childrenSkippedByCap`, `capReached: true`) |
| `maxDepth` | 2 | 3 | Index nesting depth beyond the root index; deeper indexes skipped (`max_depth_cap`) |
| `maxDocuments` | 15 | 50 | Total sitemap/XML documents fetched including root; extras skipped (`max_documents_cap`) |
| `maxTotalItems` | 1000 | 5000 | Maximum `FeedItem`s returned; stops early (`capReached: true`) |

Also: `respectRobots` default true (checks each URL with `RobotsManager`), `fallbackSlugTitle` default true (plain standard sitemaps without `news:title` derive slug titles), `initialBody`/`initialFinalUrl` for adapter reuse. Values are clamped to hard caps; `caps` echoes effective settings.

## Behaviour

- `crawlSitemapIndex(fetcher, indexUrl, opts)` performs a breadth-first crawl of `parseSitemapIndex` children; visited-URL dedupe; relative `<loc>` resolved against the final index URL; invalid/non-http(s) `loc` skipped by parser.
- Root/child URLs and every fetch go through `SafeFetcher` (DNS/SSRF/private-IP/timeouts/size caps) and `parseNewsSitemap` DTD/ENTITY rejection; metadata-only (loc, title, publication_date, keywords) — no article text or images.
- Per-document fetch/parse errors are isolated in `errors[]` (code/message/url) and remaining children continue; robots disallows and cap skips are recorded in `skipped[]`.
- Items deduped by `guid || url` across children (`stats.duplicates`).
- Built into feed adapters: when a registry feed with `kind: "sitemap"` returns a sitemap index, `fetchFeed` expands it via the crawler with adapter caps (children 10, depth 2, documents 12, total items 200) reusing the already-fetched index body. Direct `<urlset>` news sitemaps still use `parseNewsSitemap`.

## Result shape

`{ version, indexUrl, items, stats, caps, errors, skipped }` where `stats = { documentsFetched, indexesFetched, sitemapsFetched, childrenDiscovered, childrenQueued, childrenSkippedByCap, items, duplicates, capReached }`.

## Known gaps

- Sitemap indexes larger than the caps are intentionally truncated; raise caps only with a load/cost review (see `docs/ops/SOURCE_API_COST_REPORT.md`).
- No index caching/lastmod short-circuit in this base crawler; each due feed poll re-fetches its children (conditional GET only on the root response). The incremental adapter `crawlSitemapIncremental` (`docs/ops/INCREMENTAL_SITEMAP_ADAPTER.md`, PRJ-6071) adds index conditional GET / 304 short-circuit, child `lastmod` skip, stale/duplicate filtering, per-run caps, lineage and permission-gated extraction queue.
- Standard sitemaps without news metadata rely on URL slug titles (`fallbackSlugTitle`), which may be low quality; prefer news sitemaps for ingestion feeds.
- **Tests:** `packages/ingestion/test/feed-discovery-sitemap.test.ts` covers nested BFS, dedupe, all caps, clamping, fetch errors, robots, unsafe root/child URLs, and `fetchFeed` sitemap-index integration.
