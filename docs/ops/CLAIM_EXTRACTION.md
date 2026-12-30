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

## One claim, many outlets (`claim-dedup-v2`, PRJ-5654)

`packages/core/src/claimDedup.ts` lists each claim in a story's coverage once, with its first source and every mention.

- **Joined** when two claims share most of their words, the verb, the subject, the numbers and "not".
- **Kept apart** when unsure, and always when a prediction meets a report that it happened.
- **`independentMentions`** counts outlets after joining those that share wire copy, an owner, an agency credit or eight words in a row.
- **`soleSpeaker`** is set when every mention credits the same person. The outlets then agree on who said it, not that it is true.

Tried on 2,107 live stories from 30 Dec 2026: 51 of about 3,000 claims were made more than once, 13 of them by two or more outlets, and 3 of those 13 were shared copy. All 36 joins with different wording were read by hand and were right. Many repeats are missed, because outlets word the same fact differently. Matching on meaning would need the model in ADR 0010, which is not approved.

## Who supports or denies a claim (`claim-stance-v1`, PRJ-5656)

Counting mentions alone can make a dispute look like agreement. Each outlet is now counted once per claim:

| Stance | Meaning |
| --- | --- |
| `supports` | States it as fact |
| `refutes` | Says it is not so: "has not approved", "no evidence that", "false claim that" |
| `reports` | Passes on what someone else says, for or against: "police say", "allegedly", "minister denies" |
| `unclear` | States it and also says it is not so |

- `disputed` is true when an outlet refutes the claim or names someone who denies it. `denials` gives the text and who denies it.
- A person's denial is not the outlet's. "Minister denies taking bribes" counts as `reports`, with `deniedBy: "Minister"`.
- `independentSupport` counts outlets stating it as fact, after joining those with shared copy, owner or wording.
- Nothing is stored. Stances are worked out on request, so a new version applies to old stories at once. They do not affect ranking.

**Accuracy:** 27 of 30 on headline pairs written after the rules were finished and scored once, and 59 of 62 on the pairs used to adjust them (`fixtures/evals/claim-stance.json`). Claude wrote and labelled all of them, and they are invented. The bar set in the test is 85%. No pair was wrongly called a denial. Twice a different claim was joined as support.

**On live stories:** in 1,775 groups from 30 Dec 2026, no claim was disputed, so no real dispute has been seen yet. Two more repeats were joined than before, both right. The time taken did not change.

## Known limits

- English only. Other languages usually give no claims.
- Headlines drop words, so noun and verb uses get confused ("strikes", "needs"). This causes most errors.
- Many headlines have no usable claim. Treat an empty list as "not known", not "nothing claimed".
- The bias rule rarely matters yet. Of 728 live headlines on 2026-12-29, 3 matched any framing cue and 1 of those was attributed. Bias scores mostly reflect the outlet prior.
- Bias scoring leaves out quoted and attributed wording. See `docs/legal/RANKING_CHANGELOG.md`.
