# Claim extraction and attribution (`claims-v1`)

- **Tickets:** PRJ-5651, PRJ-5652
- **Code:** `packages/core/src/claims.ts`, schema in `packages/shared/src/claims.ts`

Each headline and excerpt is split into atomic claims. No model or paid service is used, and nothing is stored: claims are worked out on request from text we already hold, so there is no backfill.

## What a claim holds

| Field | Meaning |
| --- | --- |
| `text`, `start`, `end` | Verbatim span of the headline or excerpt |
| `subject`, `predicate`, `object` | The parts of the claim |
| `modality` | `asserted`, `alleged` or `predicted` |
| `attribution.type` | `outlet_assertion`, `attributed_quote`, `allegation` or `reported_claim` |
| `attribution.speaker` | Who says it, or null |
| `attribution.strength` | `strong` (confirms), `neutral` (says), `weak` (claims) |
| `confidence` | Below 0.7 the main verb was a guess, and nothing should act on the claim |

A candidate that fails the schema is tried again without its optional fields. If that fails too, it goes in `quarantined` with the reasons.

## Accuracy

| Check | Result |
| --- | --- |
| Labelled fixture (`fixtures/evals/claims-eval.json`) | Gate: precision and recall ≥0.9, attribution ≥0.95 |
| 143 live headlines, fetched 2026-12-29 and unread before the rules were frozen | 82 usable claims, about 83% judged correct |

The fixture was written alongside the rules, so it guards against regressions and does not measure real accuracy. The live figure does. It is one reviewer's judgement on one day's headlines, and those headlines are not kept in the repository.

**The tickets ask for an "agreed" accuracy level, and none has been set.**

## Known limits

- English only. Other languages usually give no claims.
- Headlines drop words, so noun and verb uses get confused ("strikes", "needs"). This causes most errors.
- Many headlines have no usable claim. Treat an empty list as "not known", not "nothing claimed".
- The bias rule rarely matters yet. Of 728 live headlines on 2026-12-29, 3 matched any framing cue and 1 of those was attributed. Bias scores mostly reflect the outlet prior.
- Bias scoring leaves out quoted and attributed wording. See `docs/legal/RANKING_CHANGELOG.md`.
