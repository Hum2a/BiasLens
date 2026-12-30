# BiasLens internal moderation & fairness handbook (PRJ-6226)

- **Handbook version:** v1.0 (`MODERATION_HANDBOOK_DOC_VERSION = "1.0"`, code helpers `moderation-handbook-v1` in `packages/shared/src/moderationHandbook.ts`)
- **Status:** active internal handbook; reviewed each quarter and after any moderation incident or policy change
- **Audience:** Humza/operators, trained volunteer moderators, fairness reviewers
- **Related:** `docs/ops/MODERATION_RUNBOOK.md`, `docs/legal/MODERATION_TRANSPARENCY_REPORT.md`, `docs/legal/CONTROVERSY_DIRECTION.md`, `docs/legal/OUTLET_APPEALS.md`, `docs/legal/TAKEDOWN_WORKFLOW.md`, `docs/ops/RUNBOOK_BREACH.md`

## 1. Principles

1. **Estimates, not verdicts.** Bias/framing scores describe framing patterns; they never label a claim true/false or a person's politics. Moderators correct systems (labels, sources, scores), not opinions.
2. **Safety first, then transparency.** Hard-block safety risks (graphic violence, self-harm, sexual content involving minors, hate targeting, credible legal/defamation risk) are removed first and explained second; do not leave harmful content visible while debating process.
3. **Both versions.** For cluster/label disputes, show all outlet headlines side by side; never adjudicate from a single headline screenshot.
4. **Record reasons.** Every decision requires a plain-language reason with a policy reference; reasons must never contain personal data (emails, phone numbers, addresses).
5. **Fairness is measurable.** We review decision volumes, overturns and slice disparities (topic, lean band, source) and publish aggregate transparency reports. A disparity flag triggers review, not an automatic conclusion of bias.
6. **Appeals are a right.** Outlets can appeal bias labels/corrections through the verified-domain workflow; readers/agents can report issues. Appeals follow published SLAs and are logged with label/correction history.
7. **No personal data in moderation logs.** Audit metadata uses IDs and policy refs; report personal-data exposure immediately as an incident.

## 2. Roles and access

- **Admin (operator):** holds the dedicated `admin`-scoped API key (ADR 0006); can issue/rotate keys, quarantine sources, apply moderation decisions, view audits/usage, decide appeals.
- **Moderator (trained reviewer):** applies review queue decisions using an admin/moderator key under operator supervision; must complete onboarding calibration at >=85% before live decisions.
- **Fairness reviewer:** audits weekly/monthly slices, QA samples, and calibration prompts; may request rubric/lexicon changes or re-training; records outcomes in audit notes.
- **Agents:** never receive admin scope; agents can report issues via `report_story_issue` and submit caption/angle feedback.

## 3. Review queue and decision ladder (MOD-2)

| Situation | Default action | Policy ref |
| --- | --- | --- |
| Risk >= 85, hard risk flags (graphic violence, self-harm, sexual content, hate targeting) | Keep hidden / `takedown` with reason | MOD-2.1 Hard-block risk |
| Risk 60-84 (review tier), unverified allegation, sensitive topic | `quarantine` until reviewed; then `clear` with reason or `takedown` | MOD-2.2 Review-tier risk |
| False-positive flag with no remaining risk signals | `clear` (lifecycle back to developing); log lexicon fix if systemic | MOD-2.3 Clear with reason |
| Satire/misclassified source role used for corroboration | Correct metadata, re-run pipeline, review affected cluster | MOD-2.4 Source role corrections |
| High-impact political/legal label dispute with reviewer disagreement | Dual review + adjudication; record rationale | MOD-2.5 Dual review |
| Future/impossible timestamp or provenance anomaly | Keep `quarantined` until verified | MOD-2.6 Provenance anomalies |

## 4. Caption and safety moderation (MOD-3)

- **MOD-3.2 Automated caption guardrails:** reject captions with personal names, loaded/defamatory language, hate, medical misinformation or disallowed links; tell the agent to use a validated `captionDrafts` variant or the caption validator. Do not edit an agent's caption silently.
- **Risky memes:** high-risk stories require human approval (`allowRisky`); risk >= 85 is never returned for memes. Cautious reviewer persona example: `docs/api/AGENT_EXAMPLES.md` (`npm run examples:agents`).
- **Images:** no publisher images/ripped assets in memes; only original layouts, CC0 or owned/licensed assets from the register.

## 5. Takedown, corrections and appeals (MOD-4, MOD-5)

- **MOD-4.1 Notice and takedown:** valid notices get interim action, purge/hide from feeds/dossiers/handoffs, audit record, response within the published SLA, and source review if systemic (`docs/legal/TAKEDOWN_WORKFLOW.md`).
- **MOD-5.1 Outlet appeals:** verify publisher-domain contact, track 120h SLA, record decision/resolution and label/correction history (`docs/legal/OUTLET_APPEALS.md`).

## 6. Fairness review and transparency (MOD-6)

- **MOD-6.2 Disparity review:** moderation transparency report computes overturn rates by topic/lean/source slices and flags slices with >=2 decisions whose overturn rate exceeds `max(10%, 2x overall + 10pp)`. A flag means "review this slice", not "confirmed bias". Record reviewer notes and actions (or "no action, reason").
- **Weekly cadence:** each week the fairness reviewer runs the moderation report for the previous 7 days, reviews disparity flags, reviews the weekly QA sample (section 8), and files remediation tickets where warranted.
- **Quarterly bias audits:** recurring audit report template (`docs/ops/REPORT_TEMPLATE.md`), calibration drift and rubric changes are recorded in `CHANGELOG.md` / `RANKING_CHANGELOG.md`.

## 7. New moderator onboarding and calibration (>=85%)

Before taking live decisions, a new moderator completes:

1. Read this handbook, the moderation runbook, takedown workflow and appeals doc.
2. Complete the calibration set `fixtures/evals/moderator-calibration.json` (12 scenarios, answer key + policy refs).
3. Score at least **85%** (`MODERATOR_CALIBRATION_PASS_THRESHOLD = 0.85`) using `scoreModeratorCalibration(responses, key)`.

- A score of 11/12 (0.9167) or 12/12 passes; 10/12 (0.8333) fails — retake after reviewing the `policyRefsToReview` returned by the scorer.
- Retakes are logged; two failed attempts route to the operator for 1:1 coaching before a third attempt.
- Calibration is refreshed whenever policy references change or a new moderator joins; results are audit evidence.

## 8. Weekly QA sample (reviewed weekly)

- **Cadence:** weekly (`WEEKLY_QA_CADENCE = "weekly"`), run in the first working day after the week ends.
- **Sample:** `selectWeeklyQaSample(decisions, { weekStart })` deterministically selects **5** decisions per week (`WEEKLY_QA_SAMPLE_SIZE = 5`, `moderation-handbook-v1`) keyed by weekStart + decision id so the sample is repeatable for audit.
- **Checklist (applied to every sampled decision):**
  1. Policy reference cited and matches the decision.
  2. Reason recorded in plain language without personal data.
  3. Both versions/outlet headlines shown for label or cluster decisions.
  4. Appeal/takedown path offered where applicable.
  5. Disparity flag reviewed if slice overturns exceed threshold.
- **Outcome:** record `agree` / `coach` / `overturn` in the weekly log; `overturn` re-opens the decision and counts toward the transparency report; themes feed back into calibration prompts and handbook updates.
- **Weekly QA log template:**

```
Week starting: YYYY-MM-DD
Reviewer:
Sample (5 decision IDs):
| Decision | Agree/Coach/Overturn | Notes | Policy ref |
| --- | --- | --- | --- |
Disparity flags reviewed: ...
Actions / tickets filed: ...
```

## 9. Incidents and escalation (MOD-7)

- **MOD-7.1 Personal data hygiene:** if personal data appears in a public reason/log, redact immediately and flag a privacy incident; follow `RUNBOOK_BREACH.md` clocks.
- **MOD-7.2 Credential exposure:** revoke/rotate exposed admin/agent key immediately, audit actions, follow breach runbook. Never share admin keys in screenshots/chat/tickets.
- **Legal/defamation escalation:** route to operator/legal contact `biaslens@humza.website`; preserve audit evidence.
- **Who is on duty, and how fast:** [ON_CALL.md](ON_CALL.md).

## 10. Revision log

| Handbook version | Date | Change | Approved by |
| --- | --- | --- | --- |
| v1.0 | 2026-12-29 | Initial internal moderation & fairness handbook: principles, roles, decision ladder, caption safety, appeals, disparity review, >=85% calibration, weekly 5-decision QA sample, incident rules | opencode (PRJ-6226); operator review pending |

**Tests:** `apps/api/test/agent-sandbox-auth-handbook.test.ts` loads the calibration fixture, verifies >=85% pass/11/12 pass/10/12 fail behaviour, deterministic weekly QA sampling plus checklist/cadence, and asserts this handbook documents versioning, calibration threshold, weekly QA cadence and revision log.
