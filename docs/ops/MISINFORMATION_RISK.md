# Misinformation risk and fact-check matching

- **Tickets:** PRJ-5662 (`fact-check-match-v1`), PRJ-5672 (`misinfo-risk-v1`)
- **Code:** `packages/core/src/factCheckMatch.ts`, `packages/core/src/misinformationRisk.ts`
- **API:** `GET /api/v1/stories/:id/misinformation-risk`, MCP `misinformation_risk`, admin `GET /api/v1/admin/fact-check-matches`

The score (0-100) says how poorly verified a story is. It is a prompt to check, not a finding that the story is false. It is worked out on request and nothing is stored.

## What adds to the score

| Signal | Points |
| --- | --- |
| One independent source / two | 20 / 8 |
| Matching fact-check: false or retracted | 60 |
| Matching fact-check: disputed or missing context / unverified / corrected | 35 / 20 / 15 |
| Matching fact-check: supported | -15 |
| Story appears to debunk the matched claim | 5 instead of the above |
| Publisher retraction / correction | 60 / 15 |
| Known conspiracy wording | 40 |
| Satire | 35 |
| Source reliability tier 3 / 4 / 5 / none | 5 / 12 / 20 / 10 |
| Every claim is an allegation | 10 |

30 or more is `elevated` and 60 or more is `high`. `pick_for_meme` skips `high` stories unless `allowRisky` is set, and adds a short warning to `elevated` ones. If the check fails, picking carries on without it.

No bias score, lean or framing cue is read.

## Matching fact-checks

The headline and each usable claim are compared with every stored fact-check.

- **Different numbers or different names:** never a match.
- **Close wording, same word order, same numbers and names:** `match`, which counts towards the score.
- **Anything in between**, including one side being negated, or a fact-check that is undated or over a year old: `review`. It never affects the score. Admins see these in `/api/v1/admin/fact-check-matches`.

## Measured on live stories, 2026-12-29

2,167 scored stories, using headlines and the number of sources in each cluster:

| Measure | Result |
| --- | --- |
| Correlation with signed bias | 0.15 |
| Correlation with strength of bias | -0.14 |
| Average risk: left / centre / right | 18.4 / 19.6 / 20.0 (only 7 stories on the right) |
| Bands | 2,155 low, 12 elevated, 0 high |

## Known limits

- **No fact-checks are loaded in production**, so nothing can match yet. They can only be added through `POST /api/v1/admin/claim-reviews/ingest`.
- Until then the score says little: 94% of stories score exactly 20, for having one source.
- Matching compares words, not meaning. The ticket asks for embeddings, which are not used. A reworded claim is missed.
- The labelled pairs in `fixtures/evals/fact-check-match-eval.json` were written alongside the rules, so they guard against regressions and do not measure real accuracy.
- The review list is read-only. There is no way yet to confirm or reject a match.
- The points are judgement calls, not fitted to data. The tickets ask for "agreed" bounds and none have been set.
