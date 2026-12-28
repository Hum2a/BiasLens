# Ingestion formats, text cleaning, charset handling and OPML bundles

- **Tickets:** PRJ-5499 (JSON Feed), PRJ-5498 (RDF/RSS 1.0), PRJ-5500 (news sitemap), PRJ-5591 (title/summary cleaning), PRJ-5513 (gzip/brotli + charset), PRJ-5504 (OPML import/export)
- **Status:** v1, 2026-12-28

## Feed formats (`fetchFeed` kind)

| Kind | Parser | Notes |
| --- | --- | --- |
| `rss` / `atom` | `parseFeedXml` | RSS 2.0, Atom 1.0 and legacy RSS 1.0 / RDF (`<rdf:RDF>` with `dc:*` and `<dc:subject>` categories). DTD/ENTITY rejected (XXE protection). |
| `json` | `parseJsonFeed` | JSON Feed 1.0/1.1 (`version` must be `https://jsonfeed.org/version/...`). Uses `title`, `url`/`external_url`, `content_text`/`summary`/`content_html` (sanitised, ≤280 chars), `date_published`/`date_modified`, `id`, `authors`/`author`, `tags`, `language`. Max 500 items. |
| `sitemap` | `parseNewsSitemap` | Google News sitemap `<urlset>` with optional `<news:news>` (`news:title`, `news:publication_date`, `news:keywords`, `news:language`). Metadata-only: no excerpts or images. `parseSitemapIndex` expands sitemap indexes (helper for PRJ-5501). |
| `gdelt` | `parseGdeltResponse` | GDELT DOC API JSON. |
| `guardian` | `parseGuardianResponse` | Guardian Content API JSON (needs `GUARDIAN_API_KEY`). |

`json` and `sitemap` feeds respect `robots.txt` by default, use conditional GET (ETag / Last-Modified) and the same rights caps (`excerptLimit`, paywall/metadata-only rules) as RSS.

## Text cleaning (PRJ-5591)

`sanitizeText` (shared) and feed parsers:

- Strip `<script>`, `<style>`, comments and HTML tags **before and after** entity decoding so entity-encoded markup cannot survive.
- Decode numeric entities (`&#8211;`, `&#x2014;`) and common named entities (`&nbsp;`, `&ndash;`, `&mdash;`, `&hellip;`, `&pound;`, `&euro;`, curly quotes, accents, `&frac12;`, etc.); unknown named entities are left untouched.
- Collapse whitespace, remove control/zero-width/bidi characters, strip `javascript:`/`data:text/html` schemes, and truncate to the configured max (280 default; 500 for titles) with an ellipsis.
- Malformed per-item parses are skipped without failing the whole feed.

## Compression & charset normalisation (PRJ-5513)

`SafeFetcher.fetchText` sends `Accept-Encoding: gzip, deflate, br`, enforces the byte cap before decoding, then:

1. Defensively decompresses gzip / x-gzip / deflate via `DecompressionStream` if a runtime leaves the body compressed (fetch normally decodes gzip/deflate/brotli transparently; already-decoded bodies are left as-is; brotli decoding is delegated to the runtime fetch).
2. Detects charset from BOM → `Content-Type` `charset=` → XML prolog `encoding="..."` → `<meta charset=...>` → UTF-8 default, and decodes with `TextDecoder` (`iso-8859-1`/`latin1` normalised to `windows-1252` per WHATWG).
3. Strips a UTF-8 BOM; decompressed size is bounded by a 4× safety cap.

Helpers `detectCharset`, `decodeTextBytes` and `decodeResponseBytes` are exported from `@biaslens/ingestion`.

## OPML source bundles (PRJ-5504)

- `parseOpml(xml)` — OPML 1.0/2.0 parser (DTD/ENTITY rejected), preserves folder label as `category`, supports nested outlines, dedupes by `xmlUrl`.
- `outlinesToRegistryFeeds(parsed, registry)` — validates URLs (http/https, SSRF-safe), detects feeds already in the registry, and converts new outlines into **disabled** draft feeds with metadata-only defaults (`enabled: false`, `licenceStatus: "metadata_only"`, `excerptLimit: 160`, `imageRights: "none"`, `robotsStatus: "unchecked"`). Enabling still requires the legal/robots onboarding checklist.
- `registryToOpml(registry, { includeDisabled? })` / `buildOpml(title, outlines)` — OPML 2.0 export of registry feeds (publisher/region/category attributes).
- API: `GET /api/v1/sources/opml` (enabled feeds; `?includeDisabled=1` for all; `application/xml`, cache 5 min).
- CLI helper: `npm run opml -- export [out.opml] [--all]` and `npm run opml -- import <in.opml> [--write]` (without `--write` it is a dry run; `--write` appends disabled drafts to `data/source-registry.seed.json`).

## Recorded fixtures, golden outputs & dedupe keys (PRJ-5611, PRJ-5590)

- Recorded offline fixtures live in `fixtures/` (`rss/bbc-world.xml`, `rss/guardian-atom.xml`, `rss/generic-rss.xml`, `rss/rdf.xml`, `jsonfeed.json`, `news-sitemap.xml`, `gdelt.json`, `guardian-api.json`); no live network is needed to run the parser suite.
- Golden parser outputs are committed at `fixtures/evals/golden-parse.json` (8 entries / 30 items). Regenerate deliberately with `npm run fixtures:update-golden` and review the diff; `packages/core/test/golden-fixtures.test.ts` asserts exact golden matches, repeat-parse determinism, `FeedItemSchema` validity (UTC `Z` timestamps, excerpt ≤280) and normalisation to `StorySchema` with language, attribution and rights/metadata caps.
- Normalised stories carry deterministic `dedupeKeys { guid, url, titleDate }`: `guid` = hash(sourceId + trimmed/lowercased guid) or null, `url` = hash(canonical URL with tracking params stripped), `titleDate` = hash(normalised title + publish date). Story IDs use the source-scoped GUID before URL so URL slug/query changes keep IDs stable; cross-feed dedupe unions on canonical URL, guid, title+date (≥4 tokens only) and content hash. D1 re-derives keys on read (no extra migration needed).
- Crawler identity: `USER_AGENT = BiasLensBot/1.0 (+https://biaslens.humza.website/bot)` is sent by `SafeFetcher` on every request; `/bot`, `/robots.txt`, `/security.txt` and `docs/ops/BOT_CONTACT.md` document the contact flow (tests in `apps/api/test/bot-identity.test.ts`).

## Tests

`packages/ingestion/test/ingestion.test.ts` covers: RDF fixture, entity decoding, JSON Feed parse + fetchFeed kind=json, news sitemap + sitemap index + DTD rejection, OPML round-trip/import/rejection, charset detection/decoding (windows-1252 end-to-end), gzip/deflate decompression; `packages/shared/test/captions.test.ts` covers entity/markup cleaning; `apps/api/test/hardening.test.ts` covers the OPML export endpoint; `packages/core/test/golden-fixtures.test.ts` covers golden parser contracts; `packages/core/test/guid-dedupe.test.ts` covers GUID stability and cross-feed collapse.
