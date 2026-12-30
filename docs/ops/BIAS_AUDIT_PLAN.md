# Bias audit plan (PRJ-5820)

- **Version:** `bias-audit-v1`
- **Status:** active; first audit run recorded in `docs/ops/BIAS_AUDIT_REPORT.md`
- **Owner:** operator/fairness reviewer (Humza or delegated reviewer); executed by `npm run audit:bias` (`scripts/bias-audit.ts`)
- **Cadence:** monthly and after any scoring rubric, preset, cue-lexicon or weighting change (`BIAS_AUDIT_CADENCE`); report archived using `docs/ops/BIAS_AUDIT_REPORT_TEMPLATE.md`
- **Outside review:** this audit is run by the project itself. The independent one is in `docs/ops/NEUTRALITY_AUDIT.md`
- **Companion docs:** `docs/ops/FAIRNESS_REMEDIATION_PLAYBOOK.md` (reweight/recalibrate/block), `docs/ops/BIAS_AUDIT_REPORT.md` (first run)

## Scope and slices

The audit covers five slice families plus the recurring scorer audit checks (Coverage/UK skew, ranking exposure and regional parity):

| Slice | What is measured | Method | Guardrail |
| --- | --- | --- | --- |
| Political lean (`political_lean`) | Partisan-cue score parity for equivalent headlines with swapped left/right cue terms | `auditPartisanCueParity` over symmetric cue pairs (neutral source prior) | parity error `|left + right| <= 5` and left negative/right positive on every pair (PRJ-5821) |
| Ranking exposure (`outlet`, `source_lean`, `establishment_stance`, `topic`) | Share of top-N ranked clusters by seeded outlet lean, institutional-trust stance, outlet and primary topic | `auditRankingExposure` over ranked clusters (top N=10/20, preset balanced/other) | top source-lean share <= 60%, top non-mixed establishment-stance share <= 70%, top outlet share <= 50%, top topic share <= 70% (PRJ-5822) |
| Regional & relatability (`region`, `relatability`) | Mean relatability (persona rubric) and UK relevance for matched regional headlines across Scotland/Wales/NI/London/England-only/UK-wide; persona tags as privacy-preserving demographic proxy | `auditRegionalAndRelatabilityBias` on `REGIONAL_RELATABILITY_FIXTURES` (PRJ-5823) | max regional relatability gap <= 25, max UK relevance gap <= 35 |
| Fandom & freshness | Deep-cut vs surface, spoiler/canon and recency | `auditFandomRecencyBias`/`auditFandomFavouritism` (PRJ-5803), freshness 72h eval | no collapse/recency bias per fandom audit |
| UK skew & inter-rater reliability | London/England skew, nation/slang coverage, kappa reliability | `auditUkRelevanceSkew`, `inter-rater reliability` report | published tolerance in `UK_RELEVANCE_AUDIT.md` / `INTER_RATER_RELIABILITY.md` |

## Procedure

1. Run `npm run audit:bias` (deterministic fixture corpus; no network/paid spend). It writes `docs/ops/BIAS_AUDIT_REPORT.md` and exits with the full JSON when passed `--json`.
2. Review parity pairs: any pair outside tolerance or wrong sign -> recalibrate cue weights (PRJ-5821 remediation).
3. Review ranking exposure slices and flags: concentration flags -> reweight preset diversity/source weights or add a diversity guardrail experiment (PRJ-5822).
4. Review regional/relatability slices and gaps: gap breach -> recalibrate relatability/UK anchors and add matched fixtures (PRJ-5823).
5. Apply the remediation playbook (`docs/ops/FAIRNESS_REMEDIATION_PLAYBOOK.md`); every remediation action is recorded in the report and filed/tracked against its owning ticket (new follow-up ticket if implementation work is needed).
6. Publish the report using the template, archive it with the weekly/quarterly review, and re-run the audit after the remediation change lands.

## Roles and evidence

- **Operator/fairness reviewer:** runs the audit, signs the report summary, files remediation tickets and checks rollback.
- **Reviewer:** tracks remediation actions to closure and verifies the next run shows the slice back within guardrail.
- **Evidence retained:** generated report (version/timestamp), JSON output, fixture versions, remediation actions and linked tickets; no personal data (persona tags are privacy-preserving proxies only).

## First audit run outcome

The first audit run (see `docs/ops/BIAS_AUDIT_REPORT.md`, 2026-12-29) passed all 6 partisan-cue parity pairs and all regional/relatability tolerances, and raised two exposure concentration flags (source-lean centre 90%, BBC 70% of top-10 fixture clusters) with remediation actions filed against PRJ-5822 in the report. Follow-up monitoring is scheduled at the next monthly audit slot. The ranking exposure first audit run is the baseline for the next scheduled bias audit.

**Tests:** `apps/api/test/bias-audit-fairness.test.ts` verifies parity/regional/exposure pure functions, remediation actions, first-run report contents, CLI output and that this plan, template and remediation playbook are present.
