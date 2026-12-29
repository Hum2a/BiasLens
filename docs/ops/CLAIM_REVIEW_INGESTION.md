# ClaimReview structured-data ingestion (PRJ-5661)

- **Version:** `claim-review-v1` (`extractClaimReviewNodes`, `mapClaimReviewRating`, `planClaimReviewIngest`, `latestClaimReviews` in `packages/shared/src/factCheck.ts`); migration `0033_claim_reviews`; relies on the fact-check registry (`docs/ops/FACT_CHECK_REGISTRY.md`).
- **Endpoints:** admin `POST /api/v1/admin/claim-reviews/ingest`; public `GET /api/v1/claim-reviews?reviewId=&sourceId=&allVersions=&limit=` (cached 30s/60s SWR).

## Input and normalisation

The admin endpoint accepts `{sourceId, payload | raw | items}` where payload is JSON-LD containing one or more `ClaimReview` nodes (single object, array, or `@graph`; non-ClaimReview nodes ignored). Only registered, enabled, non-stale, criteria-complete sources are accepted (unregistered -> 400 `UNREGISTERED_FACT_CHECK_SOURCE`; disabled/stale -> 400 `FACT_CHECK_SOURCE_UNAVAILABLE` with assessment).

Each ClaimReview node requires `url`/`@id`, `claimReviewed` and `reviewRating.ratingValue` (or string rating). Optional `reviewDate`/`datePublished`, `author.name`/`publisher`, `itemReviewed.name`, `itemReviewed.url`. Stored record:
`{version, reviewId: cr_<hash(sourceId|url)>, recordId: crv_<version>_<hash>, logicalVersion, sourceId, sourceName, url, claimReviewed, originalRating, normalizedVerdict, ratingRule, ratingConfidence, reviewDate, publisherName, itemReviewedName, claimUrl, provenance {version,sourceId,fetchedAt,contentHash}, supersedes, fetchedAt}`.
Original rating text and URL are always retained alongside the internal mapping.

## Verdict taxonomy mapping (`mapClaimReviewRating`)

| Keywords (case-insensitive) | Internal category | Rule |
| --- | --- | --- |
| satire/parody/humour | `satire` | `rating:satire_or_parody` |
| retracted/withdrawn | `retracted` | `rating:retracted` |
| corrected/correction/updated | `corrected` | `rating:corrected` |
| missing context / needs context / misleading / incomplete | `missing_context` | `rating:missing_context_or_misleading` |
| unproven / unverified / unsupported / unknown | `unverified` | `rating:unverified_or_unproven` |
| mostly/partly false/true, half true, mixed, disputed, questionable, misrepresent | `disputed` | `rating:disputed_or_mixed` |
| not true, false, fake, fabricated, incorrect, wrong, hoax, scam, no evidence, baseless | `false` | `rating:false_or_fabricated` |
| mostly true, true, correct, accurate, verified, supported, confirmed | `supported` | `rating:supported_or_true` |
| anything else | `unverified` | `rating:unmapped_default_unverified` |

## Versioning and duplicate handling

- Same logical review (`sourceId|url`) with identical content fingerprint -> `duplicate` no-op, not stored again.
- Same review with changed rating/claim/date -> new `logicalVersion = prior+1`, `recordId` versioned, `supersedes` previous record id; prior version retained. `GET /api/v1/claim-reviews` returns the latest version per review by default; `allVersions=true` returns full history (newest version first).
- New review -> `created` version 1. Missing required fields -> `rejected` with reasons (never crashes).
- Ingestion report: `{version, sourceId, fetchedAt, sourceAssessment, nodesFound, created, versioned, duplicates, rejected, results[], saved, savedRecordIds, ingestedBy, endpoint}`; saves created/versioned records and audits `claim_review.ingest` (counts only).

## Limits / gaps

- Live polling of fact-check feeds/sitemaps is operator-scheduled/not automatic yet (no paid crawler; fixtures/API ingestion only; respect robots/ToS/metadata-only).
- Matching ingested ClaimReviews to BiasLens story claims/evidence packs is PRJ-5662 (not in this slice); endpoint output is registry/ClaimReview data.
- Registry seed URLs/availability require live verification before enabling production polling.
- **Tests:** `apps/api/test/fact-check-registry-claim-review.test.ts` covers mapping/JSON-LD graph parsing/created/duplicate/versioning/rejections/unregistered/disabled/stale, API auth/validation/storage/audit/list filters/allVersions, migration/docs/changelog.
