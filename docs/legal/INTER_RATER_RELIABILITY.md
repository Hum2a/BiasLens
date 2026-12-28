# Inter-rater reliability measurement (PRJ-5722)

- **Version:** `reliability-v1` (`computeCohenKappa`, `computeFleissKappa`, `computeReliabilityReport` in `packages/core/src/reliability.ts`).
- **Purpose:** measure agreement between reviewers per label type (`bias_label`, `topic_label`, `verdict`, …) from dual/multi reviews, and trigger guideline revision when a category falls below threshold.

## Formulas

- **Cohen's kappa (2 raters):** `po = agreements / n`; `pe = Σ_c pA(c) × pB(c)`; `κ = (po − pe) / (1 − pe)` (if `pe = 1`, κ = 1 when `po = 1` else 0). Worked example: A=`[left,left,right,right]`, B=`[left,right,right,right]` → po=0.75, pe=0.50, κ=0.50.
- **Fleiss' kappa (≥2 raters per item):** for each item `P_i = (Σ_j n_ij² − R) / (R(R−1))`; overall `P̄ = mean(P_i)`; category marginals `p_j = total_j / (N·R)`; `Pe = Σ_j p_j²`; `κ = (P̄ − Pe)/(1 − Pe)` (if `Pe = 1`, κ = 1 when `P̄ = 1` else 0).
- **Report:** per label type `{ labelType, method: cohen_kappa|fleiss_kappa, raters, items, percentAgreement, kappa, meetsThreshold, threshold, guidelineRevision }`. Threshold default **0.6**.
- **Below-threshold trigger:** `guidelineRevision = { required: true, action: "revise_guidelines", reason: "kappa X is below threshold Y for <labelType>", followUp: "follow-up: revise <labelType> labelling guidelines and re-measure agreement" }`; the label type is listed in `belowThreshold` / `guidelineRevisions` so it is tracked as a follow-up rather than ignored.
- **Provenance / idempotency:** pure function of the dataset; `version`, `threshold`, `generatedAt` recorded; safe to re-run on backfill.

## Seeded dataset & API

- Fixture `fixtures/evals/reliability-eval.json` mirrors `RELIABILITY_SAMPLE_DATASET`: `bias_label` (2 raters, κ = 0.75 → meets), `topic_label` (2 raters, κ = 0.20 → below threshold → guideline revision required), `verdict` (3 raters → Fleiss κ).
- Admin endpoint `GET /api/v1/admin/reliability` (admin scope) returns the report `{ version: "reliability-v1", threshold: 0.6, generatedAt, reports[], belowThreshold[], guidelineRevisions[] }`. Tests verify formulas, per-label reports, below-threshold revision trigger and endpoint auth.
- **Follow-up process:** when a label type falls below threshold, the report's `guidelineRevisions` entry is tracked (e.g. issue/ticket "revise <labelType> guidelines"), guidelines are revised, and the dataset is re-measured; thresholds and dataset changes are recorded in `docs/legal/CALIBRATION_DATASET_CARD.md` and `CHANGELOG.md`.
