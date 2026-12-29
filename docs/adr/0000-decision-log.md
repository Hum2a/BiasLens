# Decision log

| ID | Date | Decision | Status | Ticket |
| --- | --- | --- | --- | --- |
| ADR-0001 | 2026-12-28 | New build; archive legacy Python/Firebase; salvage name/concepts/source list/outlet-bias seeds | Accepted | PRJ-5396 |
| ADR-0002 | 2026-12-28 | Cloudflare-native TypeScript stack (Workers + Hono + D1 + R2 + Queues/Cron + Static Assets); no paid AI/vectors in v1 | Accepted (veto open) | PRJ-5399, 6036–6045 |
| ADR-0003 | 2026-12-28 | Standalone repo/service; meme site consumes via REST/MCP | Accepted (veto open) | PRJ-5400, 6124 |
| ADR-0004 | 2026-12-28 | BiasLens name; score vocabulary; canonical MCP tool names | Accepted | PRJ-5410, 5414, 5415, 5417 |
| ADR-0005 | 2026-12-28 | Humza decision batch: domain `biaslens.humza.website`, quiet agent-only launch, $0 spend, rotate legacy creds, retire legacy, legal contact `biaslens@humza.website`, volunteer reviewer post-MVP, UK-first, signed spectrum labels, keep BiasLens name | Accepted (Humza: "Yes to all, continue") | PRJ-5485, 6135, 5483, 6099, 6100, 5443, 5410, 5411, 5412, 5417 |
| ADR-0006 | 2026-12-29 | Human/admin auth v1: anonymous public read; scoped hashed agent keys; dedicated admin-scoped API key for operator actions; admin UI deferred behind Cloudflare Access/OIDC SSO with MFA; staged keys separate; audit all admin actions | Accepted (recommended default) | PRJ-6109 |
| ADR-0007 | 2026-12-29 | Third-party news providers: direct publisher sources (A) + open datasets such as GDELT (B) first; commercial APIs (C) disabled until written licence, validated attribution/cache/redistribution constraints and explicit paid approval; provider policy enforced by config | Accepted (recommended default) | PRJ-6073 |

Future ADRs use `docs/adr/NNNN-slug.md`. Supersede, never delete. Humza-only decisions (domain, spend, legal contacts, public launch) are listed in [docs/product/OPEN_DECISIONS.md](../product/OPEN_DECISIONS.md).
