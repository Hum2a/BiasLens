# Summarisation evaluation (PRJ-5650)

- **Version:** `summary-eval-v1` (`packages/shared/src/summarisationEval.ts`); fixture `fixtures/evals/summary-eval.json`; baseline `fixtures/evals/summary-eval-baseline.json`; report `docs/ops/SUMMARY_EVAL_REPORT.md`.
- **Run:** `npm run eval:summaries` (writes report, exits non-zero on gate failure), `tsx scripts/summary-eval.ts --json`, `--update-baseline` (deliberate reviewed baseline refresh), `--simulate-regression` (seeded regression drill). Offline, deterministic, $0.

## Metrics

Labelled summary cases carry `sourceHeadline`, `sourceExcerpt`, `summary`, `promptVersion`, `modelVersion`, `humanScores` (`faithfulness`, `neutrality`, `coverage`, `readability` 0–1), optional `costUsd`/token pricing and `latencyMs`.

Automatic checks (`runSummaryAutoChecks`): invented/missing numbers vs source (`numbersSupported`, `inventedNumbers`), unsupported named entities via `extractEntities` (`entitiesSupported`, `unsupportedEntities`), loaded-language neutrality list (`loadedWords`), coverage of source key terms (`missingTerms`), and sentence-length readability. Combined metrics are `0.6 × human + 0.4 × automatic` per dimension; human and automatic averages are reported separately. No single blended score hides a dimension.

Cost/latency: `cost.totalUsd`, `costPer1kSummariesUsd`, `avgCostPerSummaryUsd`, `avgLatencyMs`, `p95LatencyMs`, summary count. Deterministic v1 summaries default to $0 cost; token pricing fields support future providers.

## Rollout gate

`evaluateSummarisation` gates prompt/model changes via:
- absolute thresholds per metric (defaults faithfulness ≥0.95, neutrality ≥0.9, coverage ≥0.8, readability ≥0.75);
- baseline regression deltas beyond `maxRegression` (default 0.02) for each metric;
- automatic hard failures for any `invented_number` or `unsupported_entity` case;
- missing dataset (`missing_dataset`) fails explicitly.

Any failure sets `gate.passed:false, gate.blocked:true` and CLI exits 1 (blocks rollout). Seeded `--simulate-regression` degrades case 1 scores/summary and proves threshold + regression + invented-number failures. Baseline updates are deliberate via `--update-baseline` and reviewed in PRs.

## Limitations

- Fixture is small/synthetic; live shadow sample and broader human double-labelling remain external dataset work.
- Automatic honesty checks are lexical/metadata heuristics, not semantic entailment; human scores remain required.
- No paid summarisation provider is enabled under the $0 policy.
