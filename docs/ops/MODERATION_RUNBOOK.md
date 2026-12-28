# Human review queue & moderation runbook

- **Tickets:** PRJ-5903 (supports PRJ-5451, 5902)
- **Status:** v1, 2026-12-28; admin scope required

## API

| Endpoint | Purpose |
| --- | --- |
| `GET /api/v1/admin/review` | Queue of flagged clusters (`risk >= 60`, plus `quarantined`/`takedown` clusters) sorted by risk, with risk level, flags, source names, lifecycle; plus unsafe / wrong_facts / risky / rejected feedback items. Admin scope only. |
| `POST /api/v1/admin/review/:clusterId` | Apply human decision `{ action: "clear" \| "quarantine" \| "takedown", reason: "..." }`. Reason required (>=3 chars). Returns `{ ok, clusterId, storyId, action, lifecycle, reason, reviewedBy, reviewedAt, previousLifecycle }`. |

## Actions

- **quarantine** → cluster lifecycle `quarantined`: omitted from feed/ranking/search; `GET /api/v1/stories/:id` returns 404 NOT_FOUND.
- **takedown** → lifecycle `takedown`: omitted; story returns 410 GONE; handoff lookups return 410. Use for legal/takedown requests (see `docs/legal/TAKEDOWN_WORKFLOW.md`), record reason.
- **clear** → lifecycle `developing`: story visible again. Note: if risk >= 85, pick/brief still exclude it until risk signals change (safety floor is independent of lifecycle).
- **Feedback items** are read-only evidence; resolve by acting on the linked cluster/story. Agent submission: `report_story_issue` / `POST /api/v1/stories/:id/report` with `issue: unsafe|wrong_facts|stale|duplicate|other`.

## Review guidance

1. Triage `blocked` (risk >= 85): graphic violence, self-harm, hate targeting, child sexual content, terrorism → keep hidden unless clearly a false positive; document reason.
2. `review` (60–84): defamation/legal, election integrity, health misinformation, sensitive topics → check flags/evidence, quarantine if unsafe for memes, or clear with reason.
3. Caption feedback (`unsafe`, `wrong_facts`): inspect caption drafts in the brief; if systemic, report rubric/lexicon issue and add eval fixture.
4. Never use admin key from an agent; admin keys are held by operator (Humza) or a dedicated ops agent scope, rotated via `scripts/issue-key.ts`.

## Transparency

Moderation decisions are returned with reviewer/timestamp; moderation transparency report UI is fast-follow. Legal/takedown notices follow `TAKEDOWN_WORKFLOW.md` SLA.
