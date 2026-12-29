# Transparent source reliability tiering (PRJ-5709)

- **Version:** `source-reliability-v1` (`packages/shared/src/sourceReliability.ts`).
- **Endpoint:** public `GET /api/v1/sources/:sourceId/reliability` (cached max-age 300s/swr 600s, ETag/304; unknown source 404).
- **Purpose:** replace implicit trust weighting with an explainable, versioned, appealable source reliability tier — **not a verdict on truth or journalism quality**.

## Criteria and weights

| Criterion | Weight | v1 provisional input |
| --- | ---: | --- |
| `ownership_transparency` | 30% | base from registry `trustTier` (100 − (tier−1)×20) plus ownership-type adjustment (public/nonprofit/independent +5; commercial/private 0; aggregator/state-funded −5; state_media −25; unknown −15, clamped 0..100) |
| `corrections_practice` | 25% | base − 5 (provisional until correction response records reviewed) |
| `fact_check_record` | 25% | base (provisional; external fact-check/rater licence not stored yet) |
| `original_reporting` | 20% | base + 5, or aggregator −25 / state_media −10 (syndicated copies never count as corroboration) |

Weighted score = clamp(round(Σ score×weight / totalWeight), 0..100). Tiers: **1** ≥85, **2** ≥70, **3** ≥50, **4** ≥30, **5** <30. Deterministic and idempotent; safe to re-run on backfill.

## Provenance, review and appeal

Every response includes:
- `criteria[] {id,label,weight,score,weighted,notes}` with per-criterion explanation;
- `tier`, `tierLabel`, `score`, `provisional: true` (confidence 0.35 until licensed external assessments are stored);
- `review {reviewedAt, nextReviewDueAt, reviewCadenceDays: 180}` (reviewedAt defaults to registry updatedAt / now);
- `appeal {path:"docs/legal/OUTLET_APPEALS.md", endpoint:"POST /api/v1/outlet-appeals", method:"POST", note}` — outlets can dispute with verified contact/evidence and the appeal SLA/label history is recorded;
- `provenance {ruleVersion, inputs:{publisherId,trustTier,ownershipType,ownership,hasNotes}, generatedAt, confidence}`;
- `source` metadata and `notes` explaining the provisional basis.

`computeSourceReliability(publisher, {now, reviewedAt, confidence})` and `buildSourceReliabilityMap(publishers)` are pure; cluster bundles (`docs/ops/STORY_BUNDLE.md`) include each member source's reliability summary. Ranking continues to use the existing trustTier/authority path as fallback if reliability data is unavailable (never blocks ingestion).

## Limitations / next steps

- v1 criteria are **provisional** derived from registry trustTier/ownership type, not independent scoring of corrections/fact-check/original-reporting records; multi-rater/licensed assessments remain pending external data decisions.
- Formula changes require a new `source-reliability-v*` version; old versions/provenance should be retained in any stored snapshot.
- Review cadence is 180 days; no automated calendar reminder yet (appeal process already live via `OUTLET_APPEALS.md`).
- **Tests:** `apps/api/test/reliability-story-bundle.test.ts` covers criteria/weights/tiers, ownership adjustments, determinism/provenance/review/appeal fields, endpoint/ETag/404, and bundle integration/docs/changelog.
