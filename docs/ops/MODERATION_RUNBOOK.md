# Human review queue & moderation runbook

- **Tickets:** PRJ-5903 (supports PRJ-5451, 5902)
- **Status:** v1, 2026-12-28; admin scope required

## API

| Endpoint | Purpose |
| --- | --- |
| `/#review` on the site | Review inbox (`review-inbox-v1`): safety flags, doubtful groups and lean calls, ordered by impact and the scorer's doubt. Keys: J/K move, A agree, C change, O overturn, U undo. Needs an admin key, kept in memory only |
| `GET /api/v1/admin/review/inbox` | The same list as JSON (`kind`, `limit`), with each scorer's accuracy |
| `POST /api/v1/admin/review/inbox/:itemId` | Record a decision and carry it out: `{ decision: "approve" \| "correct" \| "overturn", callKey, reason, correction }`. `callKey` comes from the list; a changed call answers 409 |
| `GET /api/v1/admin/review/inbox/:itemId` | The stories, claims and score explanations behind one call |
| `POST /api/v1/admin/review/decisions/:decisionId/undo` | Take back your own decision within 24 hours. Undoing a merge also stops the pair being suggested or merged again |
| `GET /api/v1/admin/review` | Queue of flagged clusters (`risk >= 60`, plus `quarantined`/`takedown` clusters) sorted by risk, with risk level, flags, source names, lifecycle; plus unsafe / wrong_facts / risky / rejected feedback items. Admin scope only. |
| `POST /api/v1/admin/review/:clusterId` | Apply human decision `{ action: "clear" \| "quarantine" \| "takedown", reason: "..." }`. Reason required (>=3 chars). Returns `{ ok, clusterId, storyId, action, lifecycle, reason, reviewedBy, reviewedAt, previousLifecycle }`. |

## Actions

- **quarantine** → cluster lifecycle `quarantined`: omitted from feed/ranking/search; `GET /api/v1/stories/:id` returns 404 NOT_FOUND.
- **takedown** → lifecycle `takedown`: omitted; story returns 410 GONE; handoff lookups return 410. Use for legal/takedown requests (see `docs/legal/TAKEDOWN_WORKFLOW.md`), record reason.
- **clear** → lifecycle `developing`: story visible again. Note: if risk >= 85, pick/brief still exclude it until risk signals change (safety floor is independent of lifecycle).
- **Feedback items** are read-only evidence; resolve by acting on the linked cluster/story. Agent submission: `report_story_issue` / `POST /api/v1/stories/:id/report` with `issue: unsafe|wrong_facts|stale|duplicate|other`.

## Reader reports and appeals (PRJ-6183)

Readers report a problem from a story card. Reports are anonymous. The reader's browser keeps a private code that shows them the outcome.

1. `GET /api/v1/admin/reports` lists what is waiting, most urgent first, and marks late items.
2. Fix the content first if the report is right: quarantine the story above, correct a label with `POST /api/v1/admin/overrides`, or unmerge the group. Deciding a report changes nothing by itself.
3. `POST /api/v1/admin/reports/:id/decide` with `{ "outcome": "upheld" | "rejected", "reasonCode": "...", "note": "..." }`. The reason code is required. The reader sees the reason and the note, but not who decided.
4. An appeal comes back to the same queue. It must be decided with an admin key that belongs to a different reviewer. The first reviewer gets `409 SAME_REVIEWER`.

**Targets:** 24 hours for a report, 72 hours for an appeal. Figures for the last 90 days are in the queue, and without any report text in `GET /api/v1/moderation/report`.

**Limits:** 10 reports a minute per address and 200 a day in total. A report that a story is harmful alerts reviewers who have a webhook ([ON_CALL.md](ON_CALL.md)). Other reports alert nobody. With only one admin reviewer, appeals cannot be decided.

## Agents that keep breaking the rules (PRJ-6184)

Give a strike with `POST /api/v1/admin/strikes`. See [STRIKES.md](STRIKES.md).

## Review guidance

1. Triage `blocked` (risk >= 85): graphic violence, self-harm, hate targeting, child sexual content, terrorism → keep hidden unless clearly a false positive; document reason.
2. `review` (60–84): defamation/legal, election integrity, health misinformation, sensitive topics → check flags/evidence, quarantine if unsafe for memes, or clear with reason.
3. Caption feedback (`unsafe`, `wrong_facts`): inspect caption drafts in the brief; if systemic, report rubric/lexicon issue and add eval fixture.
4. Never use admin key from an agent; admin keys are held by operator (Humza) or a dedicated ops agent scope, rotated via `scripts/issue-key.ts`.

## Transparency

Moderation decisions are returned with reviewer/timestamp; moderation transparency report UI is fast-follow. Legal/takedown notices follow `TAKEDOWN_WORKFLOW.md` SLA.
