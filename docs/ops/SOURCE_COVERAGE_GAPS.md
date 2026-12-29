# Source coverage gap report (PRJ-5615)

- **Version:** `coverage-gap-v1` (`packages/shared/src/coverageGap.ts`); public endpoint `GET /api/v1/sources/coverage-gaps` (optional `?minStoryShare=0.05`, cache 60s/120s SWR).
- **Purpose:** report where BiasLens has weak or missing source coverage by **region**, **language**, **vertical** and **bias spectrum**, so onboarding/repair work is driven by the registry instead of hard-coded scrapers.

## What it reports

For each dimension, every cell exposes `{ dimension, key, publisherCount, enabledFeedCount, storyCount, storyShare, covered }`.

| Dimension | Key derivation |
| --- | --- |
| `region` | `publisher.region` (fallback `GLOBAL`); story counts from `story.sourceId` → publisher region |
| `language` | `publisher.language` (fallback `en`) |
| `vertical` | each `publisher.verticals[]` (fallback `general`); one story counts toward each publisher vertical |
| `bias_spectrum` | `leanBandForBias(biasSeedFor(publisher.id, publisher.name).score)` — `left`/`centre`/`right`; `left`, `centre`, `right` cells always present |

Only non-quarantined/non-takedown stories are counted. Unknown-story sources are surfaced as an `unknown` cell.

**Planning target cells:** registry-only cells cannot show a category that has no publisher yet, so default targets are merged into each dimension even when empty (`DEFAULT_COVERAGE_TARGETS`, overridable via `targets` in the pure function):
- region: `GB`, `US`, `GLOBAL`, `AU`, `NZ`, `IN`, `CA`, `IE`, `EU`
- language: `en`, `ar`, `es`, `fr`, `de`, `hi`, `ur`, `zh`
- vertical: `general`, `world`, `politics`, `business`, `technology`, `science`, `health`, `environment`, `culture`, `sport`, `entertainment`, `weird`
- bias spectrum: `left`, `centre`, `right`
Empty target cells appear as `no_publisher` gaps with `publisherCount: 0`.

## Gap rules

`gaps[]` items carry `{ dimension, key, reason, current, recommendation }`:

| Reason | Trigger | Recommendation |
| --- | --- | --- |
| `no_publisher` | no registry publisher in the cell | onboard a verified publisher/feed for that cell (legal/ToS/robots checks first) |
| `no_enabled_feed` | publisher(s) exist but all feeds disabled | enable/repair an existing feed (`docs/ops/BROKEN_FEED_REPAIR.md`) |
| `low_story_share` | `totalStories >= 20` and share < `minStoryShare` (default `0.05`) | review feed cadence/source mix for that cell |

`summary` gives counts of each gap type, covered/total cells, and `coverageRatio`; `policy` records `minStoryShare`, story/publisher/feed totals. `notes` state that gaps are **planning signals, not automatic onboarding approvals** and that bias spectrum buckets use the low-confidence outlet seed prior only as a rough placeholder until multi-rater ratings are licensed (single-source ratings are suppressed).

## Registry requirements for closing a gap

Any new source added to close a gap must record in `data/source-registry.seed.json`:

- publisher: id, name, homepage, ownership/ownershipType, region, language, verticals, trustTier, attributionText;
- feed: id, sourceId, kind (`rss`/`atom`/`json`/`guardian`/`gdelt`/`sitemap`), URL, enabled, cadenceMinutes, priority, licenceStatus, paywall, excerptLimit, imageRights, attributionText, robotsStatus, tosCheckedAt;
- legal checks: robots/ToS review date and licence status; paywalled/licensed wires (AP/Reuters/Bloomberg/FT/Times etc.) default metadata-only or disabled until written licence is recorded;
- contract/recorded-fixture test + live smoke fetch (where permitted); SSRF/timeout/size/content-type caps and metadata-only normalisation are enforced by shared ingestion (`packages/ingestion/src/http.ts`), with no full-text/paywall bypass and no publisher images in memes without licensed/owned/CC0 rights.

## Endpoint and report

- `GET /api/v1/sources/coverage-gaps` returns `coverage-gap-v1` report plus `registry` snapshot (`schemaVersion`, `updatedAt`, counts) and `endpoint`.
- `npm run sources:report -- --write` writes `docs/ops/SOURCE_COVERAGE_GAP_REPORT.md` from the seed registry + recorded fixture stories offline ($0, no network).
- **Known gaps in seed snapshot:** non-English publishers (all seed publishers are `en`), regions outside GB/US/IN/AU/NZ/GLOBAL (e.g. Africa, Latin America, EU non-UK, Middle East beyond Al Jazeera), and bias-spectrum cells with disabled feeds (e.g. FT/Economist/Reuters/AP) are flagged as gaps for planning; clearing them is blocked on legal/licence/rater data where noted.
- **Tests:** `apps/api/test/source-coverage-cost.test.ts` covers pure gap rules including planning-target cells, low-story-share threshold, unknown-source handling, API endpoint/fallback validation, report script/docs.
