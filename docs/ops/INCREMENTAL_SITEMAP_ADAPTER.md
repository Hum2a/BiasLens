# Incremental news sitemap and sitemap-index adapter (PRJ-6071)

- **Version:** `incremental-sitemap-v1` (`packages/ingestion/src/incrementalSitemap.ts`; exported `crawlSitemapIncremental`).
- **Purpose:** fetch news sitemap indexes incrementally within per-run limits, skip stale/unmodified URLs, dedupe against stored articles and queue HTML headline extraction only for permitted sources.
- **Related:** base sitemap index crawler in `docs/ops/SITEMAP_CRAWLER.md` (PRJ-5501); HTML fallback boundaries in `docs/ops/HTML_HEADLINE_FALLBACK.md` (PRJ-6072).

## State carried between runs

`IncrementalSitemapState` is caller-persisted per source:

| Field | Purpose |
| --- | --- |
| `etag`, `lastModified` | Conditional GET on the index URL; a `304 Not Modified` returns `rootStatus: "not_modified"` with zero child fetches. |
| `childLastmod` | Child sitemap URL -> last processed `lastmod`; unchanged children are skipped (`unchanged_lastmod`) before any fetch. |
| `seenUrls` | Canonical article URLs already seen/stored; duplicate URLs are skipped across runs. |

## Per-run limits

| Option | Default | Hard cap |
| --- | ---: | ---: |
| `maxChildren` | 20 | 100 |
| `maxDocuments` | 25 | 100 |
| `maxTotalItems` | 500 | 2000 |
| `staleAfterHours` | 72 | 720 (30 days) |

Changing the index or child `lastmod` does not bypass caps. Exhausting a cap sets `stats.capReached = true` and records skipped URLs (`max_children_cap`, `max_documents_cap`).

## Filters, lineage and extraction queue

- Every URL goes through `SafeFetcher` plus `RobotsManager` (`respectRobots` default true); disallowed root/children are recorded in `skipped[]` without fetching.
- News sitemap items are parsed metadata-only (`loc`, `news:title`, `publication_date`, keywords). Items older than `staleAfterHours` are skipped (`stale`); duplicates are counted (`duplicates`).
- Each kept item carries `lineage = { sourceId, runId, sitemapUrl, childLastmod, itemLastmod, extractedVia: "sitemap" }` and `stats.lineageRecords` counts them.
- `htmlExtractionPermittedFor(url)` decides whether an item is queued in `extractionQueue` for HTML headline extraction; items failing the permission check increment `extractionNotPermitted` and are never fetched as HTML.
- Root/child fetch or parse errors are isolated in `errors[]` with `rootStatus: "error"` only for the root; child failures increment `childErrors` and the crawl continues.

## Result shape

`IncrementalSitemapResult = { version, sourceId, runId, indexUrl, items, extractionQueue, stats, state, errors, skipped }`.

`stats` includes: `rootStatus`, `childrenDiscovered`, `childrenSkippedUnchanged`, `childrenSkippedByCap`, `childrenSkippedRobots`, `childDocsFetched`, `childErrors`, `items`, `staleSkipped`, `duplicates`, `extractionQueued`, `extractionNotPermitted`, `capReached`, `lineageRecords`.

## Tests

`packages/ingestion/test/ingestion-adapters.test.ts` covers a large-fixture incremental run: unchanged child short-circuit, 304 index rerun with no child fetch, changed child fetching, stale/duplicate skipping, per-run caps, extraction permission split and lineage fields.
