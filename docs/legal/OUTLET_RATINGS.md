# Multi-source outlet ratings with disagreement display (PRJ-6189)

- **Version:** `outlet-ratings-v1` (`packages/shared/src/outletRatings.ts`, public `GET /api/v1/outlet-ratings` and `GET /api/v1/outlet-ratings/:sourceId`).
- **Principle:** no single external bias rater is treated as truth. Every rated outlet aggregates multiple rater entries plus BiasLens' own rubric, shows the range/disagreement and last-reviewed date, and never presents a single-source rating as fact.

## Rater entries

Each outlet record carries `ratings[]` with `{ raterId, raterName, kind: "legacy_seed" | "internal_rubric" | "independent_panel", score (-100..100), reviewedAt, sourceUrl?, note?, illustrative? }` and a `dataStatus`:

- `biaslens-legacy-2025` — legacy seed table retained for comparison until retired (`kind: legacy_seed`, reviewed 2025-12-01).
- `biaslens-rubric-v1` — BiasLens lean-axes rubric v1 (own rubric, reviewed 2026-12-28).
- `independent-panel-fixture` — illustrative independent panel placeholder (deterministic offset from seed), **clearly marked illustrative** pending licensed external rater datasets (`dataStatus: "seed_placeholder_pending_external_rater_licensing"`). It exists so disagreement is visible and tested; it must be replaced with licensed rater data before external publication.

## Aggregation & display

`aggregateOutletRatings(sourceId, record, { now })`:

- Filters entries to valid scores in range with `reviewedAt ≤ now+1d`.
- **Fewer than 2 entries** → `rated: false`, `score: null`, `range: null`, `disagreement: "insufficient_sources"`, label "Insufficient independent ratings (single source) — numeric rating not shown as fact". A lone rater is never displayed as a numeric fact.
- **2+ entries** → `score` = median, `mean`, `range { min, max, spread }`, `disagreement` (`low` spread <30, `moderate` 30–59, `high` ≥60), `sourcesCount`, `independentSourcesCount`, `lastReviewedAt` (latest), `allHaveSourceAndDate: true` and `display.label` such as `Range -60 to -15 across 3 ratings from 3 sources (median -45, spread 45, disagreement moderate); last reviewed 2026-12-28`.
- Every response includes the caveat: ratings are estimates from multiple sources and may disagree; no single rater is truth and ratings are not verdicts.

`GET /api/v1/outlet-ratings` lists all rated publishers with `dataStatusNote`; `GET /api/v1/outlet-ratings/:sourceId` returns one outlet (404 if unknown). Ratings are display-only in v1; story scoring keeps its existing explainable rubric. Tests cover multi-rater coverage, source/date presence, range/disagreement levels, single-source suppression and the API contract.
