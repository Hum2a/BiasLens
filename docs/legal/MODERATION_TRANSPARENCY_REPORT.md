# Moderation transparency report & decision audit log (PRJ-6187)

- **Versions:** `moderation-report-v1`, `moderation-policy-v1` (`packages/shared/src/moderationReport.ts`, public `GET /api/v1/moderation/report`, admin `GET /api/v1/admin/moderation/report`, decisions via `POST /api/v1/admin/review/:clusterId`).

## Immutable decision log

Every moderation decision (`clear` / `quarantine` / `takedown`) appends an audit event `moderation.decision` with:

- `actor` (reviewer), timestamp, `targetId` = cluster id, `requestId` for end-to-end tracing
- `meta.decision`/`action`, `meta.reason` (required, min 3 chars), `meta.policyVersion` (`moderation-policy-v1`)
- `meta.previousLifecycle`, `meta.lifecycle`, `meta.overturned` (clear of a quarantined/takedown cluster)
- `meta.slices { topics[], leanBand, sourceIds[] }` captured at decision time for disparity analysis

Audit events are append-only (no edit/delete API; only retention pruning), so moderation history survives cluster/content changes.

## Report fields

`GET /api/v1/admin/moderation/report?days=90` (admin, includes reviewer actors) and `GET /api/v1/moderation/report?days=90` (public, actor names redacted) return:

- `period`, `policyVersion`, `immutableAudit { appendOnly: true, note }`
- `volumes { totalDecisions, byAction, byPreviousLifecycle, byNewLifecycle }`
- `overturns { count, rate, definition: clear decisions reversing a prior quarantined/takedown lifecycle }`
- `slices { byTopic[], byLeanBand[], bySource[] }` with `{ key, decisions, overturns, overturnRate, disparityFlag }`
- `disparityFlags[]`: flags a slice with ≥2 decisions whose overturn rate exceeds `max(10%, 2× overall overturn rate + 10pp)` — prompts a disparity review rather than asserting bias
- `policyCompliance { allDecisionsHaveReason, allDecisionsHavePolicyVersion, decisionCount }`

## Report template (first periodic report, pre-launch)

```
BiasLens Moderation Transparency Report — period <from> to <to>
Policy version: moderation-policy-v1 | Audit log: append-only
1. Volume: N decisions (clear X, quarantine Y, takedown Z)
2. Overturns: N (R%) — definition: clear decisions reversing prior quarantine/takedown
3. Policy compliance: 100% of decisions include a reason + policy version
4. Slice breakdown:
   - By topic: table(key, decisions, overturns, overturn rate, disparity flag)
   - By lean band: table(...)
   - By source: table(...)
5. Disparity review: flags raised + reviewer notes + resulting actions (if none: "No slice exceeded the disparity threshold")
6. Corrections & feedback: correction/retraction volume and feedback themes (linked reports)
7. Changes this period: policy/process changes and owner
```

Weekly/quarterly publishing runs the report endpoint; slice disparities are reviewed and the review outcome recorded in the audit trail.

**Tests:** `apps/api/test/fairness-diversity-ratings-moderation-appeals.test.ts` performs moderation decisions via the API (quarantine, clear/overturn, clear non-overturn, takedown), asserts `moderation.decision` audit rows with reason/policy/slices/requestId, full admin report volumes/overturns/percentages/slices/policy compliance, public report actor redaction, and the report template document.
