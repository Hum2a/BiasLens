# Fact-check source registry and trust criteria (PRJ-5660)

- **Version:** `fact-check-registry-v1` (`packages/shared/src/factCheck.ts`; `FACT_CHECK_SOURCES_SEED`).
- **Endpoints:** public `GET /api/v1/fact-check-sources` (full registry + assessments, cached 300s/600s SWR) and `GET /api/v1/fact-check-sources/:id` (404 unknown).

## Trust criteria

Every registry entry must carry explicit evidence for all five criteria and a review date:
- `methodology_public` (weight 20): public description of how claims/ratings are checked (methodology URL);
- `corrections_policy` (20): published corrections/retraction policy;
- `funding_disclosed` (20): ownership/funding disclosed publicly;
- `nonpartisan_governance` (20): editorial independence/nonpartisan governance stated;
- `claim_review_published` (20): publishes ClaimReview structured data or documented equivalent feed.

Entry fields: `id`, `name`, `homepage`, `methodologyUrl`, `scope[]`, `claimReviewAvailability` (`yes|no|partial|unknown`), `reviewDate` (ISO), `reviewedBy`, `criteria` booleans, `enabled`, `notes?`.

`assessFactCheckSource(source, now)` produces `trustScore` (0–100), `trustStatus` (`verified` = valid + all criteria + review age ≤365d; `needs_review` = criteria present but review stale; else `unverified`), `errors`, `warnings`, `reviewAgeDays`, `reviewStale`, `canPublishVerdict` (enabled + valid + review ≤365d) and per-criterion pass/fail. **Unregistered, disabled, stale-review or criteria-missing sources cannot publish verdict labels** — ClaimReview ingestion rejects them (`UNREGISTERED_FACT_CHECK_SOURCE` / `FACT_CHECK_SOURCE_UNAVAILABLE`).

Seed registry currently includes Full Fact, Reuters Fact Check, AP Fact Check, AFP Fact Check, Snopes, PolitiFact and FactCheck.org, each with methodology URL, scope, ClaimReview availability, criteria and a 2026-12-01 review date. **Seed metadata is provisional** and must be live-verified for ToS/robots before production ingestion; docs note metadata-only, no scraping.

## API / report shape

`GET /api/v1/fact-check-sources` returns `{version, registryVersion, generatedAt, sources[{...entry, assessment}], summary {total, enabled, verified, needsReview, unverified}, criteria, notes}`. Additions to the registry require documenting criteria + review date (code review/PR); unregistered domains are never accepted as verdict sources.

**Tests:** `apps/api/test/fact-check-registry-claim-review.test.ts` covers schema/criteria/review-date/stale/disabled assessments, registry summary, lookup/404 and docs contract.
