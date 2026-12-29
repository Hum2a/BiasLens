# Feed discovery: homepage link tags and respectful well-known probing (PRJ-5502, PRJ-5503)

- **Version:** `feed-discovery-v1` (`packages/ingestion/src/discovery.ts`).
- **Admin endpoint:** `POST /api/v1/admin/sources/discover` (admin scope only; 401 anonymous, 403 non-admin) with body `{ url, includeHtml?: boolean, includeWellKnown?: boolean, maxWellKnown?: 1..8, respectRobots?: boolean, stopAfterFirst?: boolean }`. Returns **suggestions only** — never writes to the registry or enables feeds.
- **Audit:** every run appends `source.discovery_run` with redacted URL, candidate count/kinds, probed count and error count (request id preserved).

## Homepage `<link>` autodiscovery (PRJ-5502)

`discoverFeedLinksFromHtml(html, baseUrl)` pure parser finds `<link rel="alternate" ...>` (or `rel="feed"`) tags with media types:
- `application/rss+xml`, `application/rdf+xml`, `text/rss+xml` → `rss`
- `application/atom+xml` → `atom`
- `application/feed+json`, `application/json` → `json`
- `application/xml`, `text/xml` → `unknown` (candidate only; validate document on fetch)

Handles single/double/unquoted attributes, HTML entities, relative `href`s resolved against the page URL (or final redirect URL), comments ignored, safe-URL checks (`checkSafeUrl`: http/https only, no credentials/private literals), canonical URL dedupe (`canonicaliseFeedUrl`), cap 50 candidates. Non-feed alternate links (hreflang/text/html) are ignored silently; explicit feed-ish unsupported types are listed in `skipped`. No article text or publisher images are collected.

## Well-known path probing (PRJ-5503)

`probeWellKnownFeeds(fetcher, baseUrl, opts)` probes, sequentially (SafeFetcher per-host rate limit applies), a fixed conservative list exported as `WELL_KNOWN_FEED_PATHS`:
1. `/.well-known/feed.json`
2. `/.well-known/feed.xml`
3. `/.well-known/rss.xml`
4. `/.well-known/atom.xml`
5. `/feed`
6. `/feed.xml`
7. `/rss.xml`
8. `/atom.xml`

**Respectful defaults:** `maxPaths` 6 (max 8), robots.txt checked via `RobotsManager` for every candidate (default respectRobots true), `stopAfterFirst` true (stops as soon as a confirmed feed is found), XML/JSON content-type allowlist + DTD-safe parsing, SafeFetcher timeout/size/DNS/SSRF guards. Confirmed documents via `detectFeedDocument` (`rss`/`atom`/`json`/`sitemap`). 404/410 responses are recorded as skipped (`http_404`/`http_410`) and probing continues; other failures are recorded in `errors[]`; disabled/unsafe results never become candidates.

## Orchestration and suggested draft

`discoverFeedsFromHomepage(fetcher, url, opts)` optionally fetches the homepage HTML (respecting robots by default) and runs well-known probing, merging/deduping candidates by canonical URL. Response includes:
- `html { fetched, candidates, skipped, error }`, `wellKnown { probed, candidates, skipped, errors, stoppedEarly }`, combined `candidates[]`;
- `suggestedDraft { enabled: false, licenceStatus: "metadata_only", excerptLimit: 160, imageRights: "none", robotsStatus: "unchecked" }` — suggestions must go through publisher/licence/robots/ToS review (`docs/legal/SOURCE_AUDIT.md`) before being added to the registry; never auto-enabled;
- notes that candidates are suggestions only.

**Tests:** `packages/ingestion/test/feed-discovery-sitemap.test.ts` (parser/dedupe/skips, well-known robots/stop/errors/SSRF, orchestration/dedupe/draft metadata) and `apps/api/test/feed-discovery-sitemap-api.test.ts` (admin auth/validation/endpoint/audit/docs). Known gaps: no SPA/JS-rendered link discovery; JSX/HTML malformed markup beyond attribute parser best-effort; Google News/AMP special paths require explicit admin-supplied URLs; discovery never fetches guessed article pages.
