# HTML headline extraction fallback with copyright boundaries (PRJ-6072)

- **Version:** `html-headlines-v1` / selector profile `html-selectors-v1` (`packages/ingestion/src/htmlHeadlines.ts`).
- **Purpose:** metadata-only fallback for sources without feeds/APIs, only where explicitly permitted, with versioned selectors, drift detection, robots/ToS respect and a per-source kill switch.
- **Non-goals:** article body extraction, image downloading/proxying, paywall/login bypass, or bypassing robots/ToS. None of the extracted items include body text, scripts, styles or images.

## Source permission gate

`refusalReasonForSource(policy)` refuses before any extraction when any of these holds (checked in order):

| Refusal reason | Condition |
| --- | --- |
| `kill_switch` | `killSwitch: true` (immediate per-source stop) |
| `html_fallback_disabled` | `htmlFallbackEnabled` is false (default state until operator records licence/ToS evidence) |
| `paywall_refused` | `paywall: true` |
| `robots_disallowed` | `robotsAllowed: false` or `RobotsManager.check` denies the page |
| `licence_not_clear` | `licenceStatus` not one of `open_feed`, `api_free`, `api_key_free_tier`, `licensed`, `metadata_only` |
| `tos_not_permitted` | `tosAllowsHtmlExtraction` is false |

`fetchHtmlHeadlines` checks robots before fetching, uses `SafeFetcher` (SSRF/private-IP/timeout/size/content-type guards), and only accepts HTML/XHTML.

## Extraction boundaries

- Selectors are versioned in `HTML_HEADLINE_SELECTOR_PROFILES` (`html-selectors-v1`: `article` items, `h1`/`h2`/`h3` headlines). New layouts add a new profile version rather than mutating an old one.
- Extracted fields are strictly metadata: `title`, `url`, optional `excerpt`, `publishedAt`, `updatedAt`, `guid`, `author`, `categories`, plus `lineage = { sourceId, pageUrl, selectorVersion, extractedVia: "html_fallback", extractedAt }`.
- Excerpts come only from meta description/OG/Twitter description, are sanitised/stripped of markup and hard-capped at `HTML_FALLBACK_EXCERPT_LIMIT = 160` characters (`excerptLimit` can only lower it).
- Links with non-http(s) schemes, credentials in URL, or unsafe hosts (SSRF/private IP checks via `checkSafeUrl`) are skipped and counted in `skippedUnsafeLinks`.
- Scripts, styles, comments, noscript blocks and article body paragraphs are stripped/ignored; images are never extracted.

## Selector drift

- Extraction returns `status: "drift"` with `reason: "selector_drift"` and an `alert` when zero items are found, when fewer than 50% of the previous item count is extracted, or when the document is empty.
- Drift alerts have `type: "selector_drift"`, `published: false`, `action: "quarantined_no_publish"`, and include extracted vs previous counts so callers quarantine the result instead of publishing garbage.

## Tests

`packages/ingestion/test/ingestion-adapters.test.ts` covers allowed-source extraction with excerpt cap/unsafe-link skipping/body+image exclusion, all refusal reasons, drift and sharp-drop alerts, and respectful fetch with robots refusal.
