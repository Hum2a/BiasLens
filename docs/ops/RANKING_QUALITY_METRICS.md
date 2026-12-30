# Ranking quality metrics & experiment template guardrails (PRJ-6207)

- **Version:** `ranking-quality-v1` (`packages/shared/src/rankingQuality.ts`; admin `GET /api/v1/admin/experiments/template`, `POST /api/v1/admin/experiments/validate`).

## North-star metrics (the only permitted primary experiment metrics)

| Metric | Definition | Target | Source |
| --- | --- | --- | --- |
| `cluster_comprehension` | Share of readers who correctly identify what happened and that the cluster compares how outlets frame the story (rolling 7-day comprehension task). | ≥80% pass; no drop >3pp week-over-week | Weekly comprehension task, ≥30 responses |
| `source_diversity` | Effective independent owners/outlets in feed and multi-source clusters (1 − top-owner share, ownership-aware). | Top outlet share ≤45%; cluster independent-owner diversity ≥60 | `GET /api/v1/diversity` + cluster diversity |
| `correction_rate` | Share of published clusters/stories receiving a correction/retraction + median propagation time (lower is better). | No increase vs baseline; 100% propagated ≤30 min | Corrections feed + moderation report |

## Guardrail metrics

- **`ctr` — guardrail only:** CTR must never be the primary metric or sole optimisation target. An experiment that raises CTR while breaching a diversity or correction guardrail must stop.
- **`extreme_lean_exposure`:** share of impressions with |bias score| ≥60 must not increase >5pp vs control without fairness review.

## Experiment template (mandatory guardrails)

`ExperimentTemplateSchema` (`experiment-template-v1` in code) requires:

- `name`, `hypothesis`, `owner?`, `durationDays` (1–90), `minimumSampleSize?` (≥30)
- `primaryMetric` ∈ `cluster_comprehension | source_diversity | correction_rate` (CTR/guardrail metrics rejected with `primaryMetric "ctr" is a guardrail metric only...`)
- `guardrails.sourceDiversity { minTopOutletShareGuard, maxTopOutletShare, action: stop|review }` — **required**
- `guardrails.correctionRate { maxCorrectionRate, maxPropagationMinutes, action: stop|review }` — **required**
- `guardrails.fairnessSlices { maxLeanShift, maxExtremeLeanRise, maxTopicShift, maxRiskyRise, action: stop }` — **required** (PRJ-6209). A plan may lower these limits, never raise them past 10, 5, 25 and 5 percentage points
- `guardrails.ctr? { maxLiftPp, action: stop|review }` — optional guardrail
- `stopConditions[]` (non-empty; diversity + correction breach conditions)
- `fairnessReviewRequired: true` (literal)

`GET /api/v1/admin/experiments/template` returns the spec + default template; `POST /api/v1/admin/experiments/validate` validates a submitted template and returns `{ ok, errors, template, rules }`.

To run a trial on readers, see [RANKING_EXPERIMENTS.md](RANKING_EXPERIMENTS.md).

**Tests:** default template validates; CTR primary rejected; missing diversity or correction guardrails rejected; missing stop conditions rejected; extra unknown fields rejected; API requires admin and returns spec/validation; doc published internally.
