# Legacy freeze, archive tag and kill criteria

- **Tickets:** PRJ-5398 (kill criteria), PRJ-6138 (freeze/archive tag), PRJ-6134 (Vercel audit)
- **Date:** 2026-12-28

## Freeze state

- Legacy code is frozen at commit `8a23835` (last commit on old `master`).
- **Archive tag:** `legacy-2025-archive` (annotated, pushed to origin).
- **Archive branch:** `archive/legacy-python-firebase` (same tree, pushed to origin).
- On 2026-12-29 `biaslens.vercel.app` answered 503 `DEPLOYMENT_PAUSED`, so the old site is offline.
- Old master history remains; new build is merged to master via PR. No force-push or history rewrite.
- Legacy dirs (`client/`, `server/`, `get-pip.py`, etc.) are removed from master tree but recoverable with `git checkout legacy-2025-archive -- <path>`.

## Kill criteria for the old deployment (`biaslens.vercel.app` + Firebase `biaslens-2782f`)

The old deployment is considered **dead** (keep read-only frozen) until Humza retires it, because:

1. Newest article in Firestore is older than 7 days (actual: ~2025-01-29).
2. Last substantive code change > 90 days ago (actual: 2025-04-11).
3. No working pipeline credential (Currents key exposed; other provider keys/quota may be expired).
4. No tests, no reproducible build (missing `requirements.txt`), and no owner actively maintaining it.
5. New build has passed its own launch gates and can serve the reader at the chosen canonical domain.

Humza approved rotation and retirement on 2026-12-28 (ADR 0005). Operator steps (Humza, requires console access):

1. Announce/redirect `biaslens.vercel.app` to the canonical domain once chosen (PRJ-6135).
2. Export any Firebase data worth keeping (none known beyond stale articles) and record schema/quality ([FIRESTORE_AUDIT.md](FIRESTORE_AUDIT.md), PRJ-6133), then disable public reads.
3. Revoke Firebase web/admin credentials and Vercel project env secrets.
4. Archive the Vercel project (no auto-deploy from legacy branches).

## Abandon/rollback criteria for the new build

If any of the following hold for 14 consecutive days after a public/agent launch, the successor is paused and a Humza decision is raised:

- Freshness SLO missed: > 20% of enabled feeds stale > 2 h, or pipeline down > 24 h.
- No successful agent handoffs in 14 days despite agents calling MCP (or zero MCP calls by design review).
- Unresolved legal/takedown complaint or P1 security incident.
- Free-tier cost exceeds $0 without approval.
- Ranking eval regression blocks on safety/neutrality gates.

Rollback within v1: disable the Worker route via kill switch (`/api/v1/admin/kill` with admin token) or revert the deploy to the previous Worker version; data remains in D1/R2 backups (PRJ-6139/6140). Legacy is never auto-resurrected.
