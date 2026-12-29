# ADR 0006 - Human authentication and admin access architecture (PRJ-6109)

- **Status:** Accepted for v1 (recommended default; Humza may veto)
- **Tickets:** PRJ-6109 (supports PRJ-5864, PRJ-6201, PRJ-6107)
- **Date:** 2026-12-29

## Context

BiasLens v1 is agent-first: public read/pick/rank/MCP read tools are anonymous, while write tools (`claim`, `handoff`, `feedback`) and all operator actions (moderation review, key issuance/rotation, quarantines, appeals decisions, cost/usage dashboards, audits) require credentials. The v1 budget is $0 paid spend and there is no human user account system yet. We need an explicit auth architecture that (a) lets the operator run BiasLens safely now, (b) keeps the public reader open, and (c) sets a clean path to a human admin UI without mixing agent and human credentials.

## Decision

| Surface | v1 choice | Rules |
| --- | --- | --- |
| Public reader + read APIs | Anonymous | `GET /api/v1/feed`, `/api/v1/stories`, `/api/v1/stories/:id`, `/api/v1/trends`, `/api/v1/sources`, `/api/v1/corrections`, `/api/v1/mcp` read tools, `POST /api/v1/pick`, `/api/v1/rank`, `/api/v1/captions/validate`, status page, `GET /api/v1/handoffs/:id/link` (capability token only). |
| Agent write tools | Scoped hashed API keys (`Authorization: Bearer bl_live_...`) | Keys stored SHA-256 hashed with public prefix; scopes `stories:read`, `stories:claim`, `feedback:write`, `handoff:write`, `subscriptions:write`, `admin`; per-agent daily quotas, rate limits, abuse guardrails and overlap rotation (`graceSeconds`). Agent keys never receive `admin` by default. |
| Operator/admin actions | Dedicated `admin`-scoped API key held by Humza/ops only | All `/api/v1/admin/*` routes require `admin` scope; anonymous -> `401 UNAUTHORIZED`, missing scope -> `403 FORBIDDEN_SCOPE`. Admin key is separate from agent keys, rotated via `scripts/rotate-api-keys.ts` / rotate endpoint, never placed in URLs or logs. Every admin action writes an audit event (`moderation.decision`, `key.rotate`, etc.) visible at `/api/v1/admin/audit`. |
| Human admin UI | Deferred for v1 | Until a UI exists, admin work is via API/CLI/running scripts with the operator key. Never ship an unauthenticated admin route "temporarily". |
| Future human login (post-v1) | Cloudflare Access / OIDC SSO in front of any hosted admin UI, short-lived session + IdP MFA | Admin UI must sit behind Access/SSO with MFA; role mapping (moderator vs admin); no self-service signup; no long-lived shared passwords; session tokens are never API keys. Public read remains anonymous. |
| Staging/preview | Same auth checks as production; admin routes blocked anonymously | Preview/staging uses separate scoped staging keys; no production admin key in preview; smoke tests assert anonymous admin -> 401 and public read -> 200. |
| Audit & incident response | Append-only audit log with request IDs and retention (90 days configurable) | Key issuance/rotation/revocation and moderation decisions are audited; leaked key -> revoke immediately, rotate co-located secrets, follow breach runbook. |

## Consequences

- No paid auth provider in v1; zero additional spend. Operator convenience is API/CLI-first.
- No human account/password database in v1 (privacy surface stays small; DSAR flow only covers agents/readers contact data if added later).
- Admin and agent responsibilities stay separated: a compromised agent key cannot moderate, issue keys or quarantine sources.
- A future admin UI must add Access/SSO in front of it; this ADR is the prerequisite architecture decision.

## Verification

- `apps/api/test/agent-sandbox-auth-handbook.test.ts` contract tests assert: anonymous admin route (`GET /api/v1/admin/review`) -> `401`, non-admin reader key -> `403`, public read (`GET /api/v1/stories`, `POST /api/v1/pick`) works anonymously, and an admin moderation action writes a retrievable audit fixture (`moderation.decision`).
- Existing auth/rotation tests: `apps/api/test/quotas.test.ts`, `hardening.test.ts`, `review.test.ts`.
