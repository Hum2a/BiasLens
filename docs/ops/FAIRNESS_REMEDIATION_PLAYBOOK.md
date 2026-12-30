# Fairness remediation playbook: reweight, recalibrate or block (PRJ-5824)

- **Status:** active playbook for remediation actions raised by `npm run audit:bias` (see `docs/ops/BIAS_AUDIT_PLAN.md` and `docs/ops/BIAS_AUDIT_REPORT.md`)
- **Owner:** operator/fairness reviewer; changes follow normal PR/CI gates (no silent weight changes, never rewrite master history)

## Decision ladder

Use the least invasive rung that fixes the measured issue; escalate if the next audit run still breaches the guardrail.

### Monitor
- **When:** audit clean (no guardrail breach) or only a one-run borderline value with low sample size.
- **Action:** keep cadence, note in report, re-check next run or after any scoring/preset/lexicon change. Ticket ref: PRJ-5825.

### Reweight
- **When:** ranking exposure flags (`source_lean_concentration`, `outlet_concentration`, `topic_concentration`, `unknown_source_lean_share`) or feed slice concentration without a cue/lexicon asymmetry.
- **Action:** adjust preset diversity/authority/source weights or add a diversity guardrail experiment; bump `PRESET_VERSION` + `RANKING_CHANGELOG` if preset weights change; require experiment template with diversity/correction guardrails and a readout ([RANKING_EXPERIMENTS.md](RANKING_EXPERIMENTS.md)); compare exposure slices before/after (`report_exposure_delta`). Prefer reweighting over hard filtering.
- **Evidence:** before/after audit report, preset version bump, eval/ranking tests; rollback = restore previous preset profile (`previousRankingProfile`).

### Recalibrate
- **When:** partisan-cue parity pair fails tolerance/sign (`parity_fail`), regional relatability/UK relevance gap breaches tolerance, fandom/freshness audit flags, or cue/lexicon asymmetry.
- **Action:** adjust the specific cue/lexicon weight or anchor set (not the whole scale), add the failing case to regression/calibration fixtures, bump the relevant rubric version (`scores-v1`/`lean-axes-v1`/`uk-relevance-v1`/`personas-v1`/`fandom-v1`) and record in `CHANGELOG.md` / `RANKING_CHANGELOG.md`; re-run audit and calibration tests.
- **Evidence:** pair/gap row before/after, updated fixture, rubric version bump and eval results.

### Block
- **When:** a source, format, cluster or pattern cannot be made safe/representative by reweighting/recalibration (e.g. hard-block risk, ripped assets, repeated policy breach, source-rights expiry or legal takedown).
- **Action:** block or disable using existing guardrails: hard-block risk >=85 (ranking/pick/brief), source quarantine/disable (`/api/v1/admin/sources/:id/quarantine` or registry disable), template publish gate/asset-policy exclusion (`assessFormatAssetPolicy`), or takedown lifecycle (`/api/v1/admin/review/:clusterId`). Record reason and audit trail; notify/appeal route where applicable; rollback requires explicit review.
- **Evidence:** lifecycle/quarantine/disable record, audit event, status-page note if public impact.

## Escalation triggers

- Re-run audit immediately after remediation; if a guardrail is still breached in two consecutive runs, escalate to operator/fairness reviewer and consider a Block decision or human-review gate for the affected slice/feature.
- Any remediation affecting published scores/labels must update methodology/transparency docs and preserve old score versions for audit.
- Changes to legal/contact/publisher policies are Humza-only decisions; stop and batch them rather than acting unilaterally.

## Remediation ticket template

Use this remediation ticket template when filing follow-up work:

```
Title: [fairness] <slice/metric> remediation - <trigger>
Trigger: <audit flag / pair / gap>
Level: reweight | recalibrate | block
Evidence: docs/ops/BIAS_AUDIT_REPORT.md (<run timestamp>, row/flag)
Change: <weights/anchors/fixture/block action>
Owner / due: <operator/reviewer>, next monthly audit
Verification: re-run `npm run audit:bias -- --json`; attach before/after slice metrics; all gates green
Rollback: <previous profile/rubric/version or unblock steps>
```

## First run remediation actions

The first audit report (`docs/ops/BIAS_AUDIT_REPORT.md`) records two exposure flags (source-lean centre 90%, outlet concentration BBC 70% in the top-10 fixture ranking) and emits `rem_exposure_*` actions (level `reweight`, ticket PRJ-5822). Parity (6/6 pairs within tolerance) and regional/relatability gaps (relatability 0 <= 25, UK relevance 3 <= 35) were clean, so no recalibration/block action was required for this run.

**Tests:** `apps/api/test/bias-audit-fairness.test.ts` checks remediation action mapping for parity/exposure/regional failures, playbook headings/sections and first-run report remediation actions.
