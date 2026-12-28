# Numeric claim normalisation & cross-source comparison (PRJ-5653)

- **Version:** `numeric-claims-v1` (`extractNumericClaims` / `findNumericConflicts` in `packages/core/src/numericClaims.ts`).
- **Fields parsed** (per headline and excerpt, with original `raw` text and `start`/`end` spans retained):
  - **Money:** prefixed (`£2 million`, `$1.5bn`, `€3,200`) and suffixed (`5 million pounds`, `10 dollars`) → `value` in base units + `currency` (`GBP`/`USD`/`EUR`), canonical `GBP 2000000`.
  - **Percentages:** `12%`, `3.5 per cent`, `20 percent` → `value`, `unit: "%"`, canonical `12%`.
  - **Dates:** `28 December 2026`, `December 28, 2026`, `2026-12-28`, `28/12/2026` (UK DD/MM/YYYY) → canonical `YYYY-MM-DD`.
  - **Quantities:** `5km`, `10 miles`, `500kg`, `30°C`, `10 years` → canonical unit (`km`, `mi`, `kg`, `t`, `°C`, `m`, `ft`, `in`, `years`, `months`, `weeks`, `days`, `hours`) + `value`.
  - **Ranges:** `£2 million to £3 million` → `min`/`max`/`currency`, canonical `GBP 2000000–3000000`; `10-15%` → `min`/`max`/`unit`, canonical `10–15%`.
  - **Vague quantifiers** flagged separately (never mixed into numeric claims): `many`, `most`, `some`, `several`, `few`, `hundreds`, `thousands`, `millions`, `billions`, `numerous`, `countless`, `dozens`, `majority`, `vast majority`, `a lot`, `plenty`, `almost all`, `nearly all`, `significant number`, `large number`, `handful`.
- **Overlap rule:** ranges take precedence over their endpoints; earliest/longest candidate wins; vague quantifiers inside numeric spans are ignored.
- **Cross-source comparison:** `findNumericConflicts(entries)` groups numeric claims by canonical metric key (`money:GBP`, `percentage:%`, `quantity:km`, …) and flags keys where two stories report different values, returning both `storyId`/`sourceId`/`raw`/`value` entries. MemeBrief full mode exposes `numericClaims` and `numericConflicts`; stories expose `numericClaims` in full dossier/feed/full brief.
- **Calibration:** `fixtures/evals/numeric-claims-eval.json` (22 fixtures covering money/percentage/date/quantity/range/vague); test requires ≥95% exact normalisation match (currently 22/22).
- **Failure behaviour:** deterministic regex parser with bounds-checked dates/units; unmatched text yields no claim and never blocks ingestion or ranking.
