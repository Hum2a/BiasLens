# Lean scorer name-bias audit, extreme-lean escalation and calibration thresholds/dataset card (PRJ-5744, PRJ-5745, PRJ-5817)

- **Versions:** `lean-scorer-audit-v1`, `extreme-lean-escalation-v1`, `calibration-acceptance-v1`, `calibration-dataset-card-v1` (`packages/core/src/leanGovernance.ts`).
- **API:** `GET /api/v1/lean/rubric`, `POST /api/v1/scores/extreme-lean/assess`; calibration thresholds/dataset card exposed via `GET /api/v1/scores/contract`.
- **Fixtures:** `fixtures/evals/lean-audit-eval.json` (balanced left/centre/right calibration cases + party/politician/policy name-swap probe).

## Published text-first lean rubric & name-bias audit (PRJ-5744)

`publishLeanRubric` publishes separate axes and anchored bands from `TopicLean` and `FramingLean` plus institutional trust: `anchorsPerBand` (left/centre/right) all >= **20** (`minAnchorsPerBand:20`, `allBandsMeetMinimum:true`), with axis counts and notes that lean is text-first (not outlet reputation). `GET /api/v1/lean/rubric` exposes the full anchor lists.

`auditLeanScorer({cases, names?, neutralTemplate?, thresholds?})` evaluates combined text lean (`0.5 × topic + 0.5 × framing`) against labelled expected scores/bands:
- `mae`, `midpointError` for centre-labelled cases vs `NEUTRAL_LEAN_MIDPOINT` (0), `bandAccuracy` (`left ≤ -15`, `right ≥ 15`, else `centre`);
- `nameBias` = `auditLeanNameBias`: swaps party/politician/policy names into a neutral sentence (`"The {name} spokesperson announced the policy in a statement."`), scores each, and checks spread <= tolerance 5 so names alone do not shift lean;
- thresholds `maxMae:20`, `maxMidpointError:15`, `maxBandAccuracyMin:0.75`, `maxNameBiasSpread:5`; failures list explicit metrics. Fixture audit passes with MAE 0, midpoint error 0, band accuracy 1 and name spread 0.

## High-confidence extreme lean escalation (PRJ-5745)

`resolveExtremeLeanPolicy` defaults: `extremeScoreAbs:85` (env `LEAN_EXTREME_THRESHOLD`, clamped 50..100), `minConfidence:0.8` (env `LEAN_EXTREME_MIN_CONFIDENCE`, clamped 0..1), `reviewQueue:"lean_extreme_review"`, SLAs 24h senior / 48h standard. `assessExtremeLeanEscalation`:
- `abs(score) >= threshold` and `confidence >= minConfidence` -> `escalationRequired:true`, `tier:"senior_review"`, dual human review (`dual_human_review`, `independent_second_rater`, `hold_extreme_label_until_review`, `publish_methodology_caveat`), `dualReviewRequired:true`, 24h SLA, status `queued_for_review`;
- extreme score with lower confidence -> `tier:"standard_review"`, actions `single_human_review` + `publish_confidence_caveat`, 48h SLA;
- below threshold (e.g. 84) -> `tier:"none"`, no queue.
Deterministic `recordId`; `decideExtremeLeanEscalation` requires escalation, reviewer, reason and adjusted score for adjust/downgrade, returning a resolved audit record.

## Calibration acceptance thresholds & dataset card (PRJ-5817)

`CALIBRATION_DATASET_CARD` (`calibration-dataset-card-v1`) defines name, publisher/contact, intendedUse (calibrating rubrics, regression gates, sliced audits), notIntendedUse (verdicts on outlets/individuals, truth adjudication, unreviewed training), population (synthetic + human-labelled fixtures; no private user data), slices, labelling rules (double-label tasks, min double-label rate 0.3, kappa >=0.6, adjudication required), drift check (max score delta 10 per release), ethics, maintenance and embedded thresholds.

`CALIBRATION_THRESHOLDS` per task: `lean` (mae<=15, midpointError<=10, bandAccuracy>=0.8, nameBiasSpread<=5, interRaterKappa>=0.6), `emotion` (macroF1>=0.7, kappa>=0.6), `sentiment` (accuracy>=0.85, maxSliceErrorRate<=0.25, kappa>=0.6), `clustering` (pairwiseF1>=0.8), `verdicts` (macroF1>=0.8, falseLabelRate<=0.02). `evaluateCalibrationAcceptance({task, metrics})` fails on missing required metric, below min or above max bounds, cites the dataset card and returns explicit failures; unknown tasks fail.

## Limitations

- Anchor counts/rubric are English-first; multilingual lean calibration and larger human double-labelling remain external dataset work.
- Escalation assessment/decision helpers are pure; wiring to the live review queue/notifications is a follow-up UI/ops integration.
- Calibration thresholds are initial pre-launch gates; real dataset metrics must be populated by the human labelling programme.
