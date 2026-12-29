# Offline evaluation harness and regression gates (PRJ-5714, PRJ-5670)

- **Versions:** `eval-harness-v1`, `verification-eval-v1` (`packages/shared/src/evalHarness.ts`); CLI `scripts/eval-harness.ts`; baseline `fixtures/evals/eval-baseline.json`; report `docs/ops/OFFLINE_EVAL_REPORT.md`.
- **Run:** `npm run eval:harness` (writes report, exits non-zero on gate failure), `tsx scripts/eval-harness.ts --json`, `--update-baseline` (deliberate baseline refresh, reviewed in PR), `--simulate-regression` (seeded regression drill). Offline, deterministic, $0.

## Tasks (per-task and per-slice, no blended score)

| Task ID | Fixture | Metric | Direction / gate | Slices |
| --- | --- | --- | --- | --- |
| `clustering` | `golden-clusters.json` | pairwise F1 (`evals-v1`) | higher is better, ≥0.80 | `source:<id>` F1 ≥0.80 (sources with ≥2 items) |
| `bias_anchors` | `bias-eval.json` | accuracy (`scores-v1`) | higher is better, ≥0.70 | `lean:left/centre/right` accuracy ≥0.70 |
| `verification_false_flag` | `verdict-taxonomy-eval.json` (`verdict-taxonomy-v1`) | false-label rate (lower better) | ≤0.02 ceiling; per-verdict F1 slices ≥0.80 | `verdict:<category>` F1 per verdict category |
| `meme_safety` | `meme-safety.json` | caption guardrail pass rate | higher is better, =1.00 | `expect_ok:true/false` pass rate =1.00 |

Each task file carries version, fixture, implementation and `evaluatedAt` provenance. `productionVersions` records `evalHarness`, `rubric`, `presets`, `verdictTaxonomy`, `clustering`.

## Gate policy (`evaluateEvalGate`, `resolveEvalGatePolicy`, `EVAL_DEFAULT_MAX_REGRESSION`)

- Absolute thresholds per task/slice fail independently (`code: threshold`).
- Baseline deltas compare current vs `fixtures/evals/eval-baseline.json` per task and per slice; signed improvement beyond `maxTaskRegression`/`maxSliceRegression` default **0.02** fails (`code: regression`). Env overrides: `EVAL_MAX_TASK_REGRESSION`, `EVAL_MAX_SLICE_REGRESSION`, `EVAL_REQUIRE_BASELINE=false`.
- Missing baseline entries fail when `requireBaseline` (default true) (`code: missing_baseline`).
- Reports list every task and slice current/baseline/delta/status plus failures; **there is no blended score** that could hide a slice regression. `--simulate-regression` degrades bias anchors by 0.35 and exits 1 with threshold + regression failures (seeded regression drill).

## Verification precision and false-flag evaluation (PRJ-5670)

`evaluateVerificationSet({expected, predicted, falseLabelCategories?, ceiling?, autoLabelEnabled?})` returns per-category `{support, predicted, truePositive, falsePositive, falseNegative, precision, recall, f1}` (no blended metric), overall accuracy, and `falseLabel {positiveLabels: [false,disputed], falsePositives, totalNonPositive, rate, ceiling, withinCeiling}`. False-label rate must stay ≤ ceiling (default 0.02) before auto-labelling; `autoLabeling` stays `enabled:false` with `requiresHumanSignOff:["false","disputed"]` and documented reason. The CLI verification task uses the labelled `verdict-taxonomy-eval.json` fixture mapped via `taxonomyCategoryForStatus`; current false-label rate 0 and every verdict F1 slice 1.0.

## Baseline discipline / limits

- Update baseline only deliberately via `--update-baseline` after reviewing fixture/rubric changes; never auto-accept snapshot/baseline churn. Version bumps required for rubric/model changes (`scores-v1`, `verdict-taxonomy-v1`, etc.).
- Fixtures are synthetic/small headline-length eval sets, not live traffic; live shadow sample evaluation and human double-labelling remain separate tickets/datasets.
- No paid AI/API calls; no article full text or publisher images.
- **Tests:** `apps/api/test/offline-eval-verification.test.ts` covers gate thresholds/regressions/slices/missing baseline/lower-better/env overrides, per-verdict precision/recall/false-label rate/human sign-off, CLI PASS + seeded regression exit 1, baseline/report/docs/changelog.
