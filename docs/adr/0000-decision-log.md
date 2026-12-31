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
| ADR-0008 | 2026-12-30 | Pipeline stages, and what happens when one fails | Accepted | PRJ-6068 |
| ADR-0009 | 2026-12-30 | How stories are scored, and what happens when scoring fails | Accepted | PRJ-6080 |
| ADR-0010 | 2026-12-30 | Use an embedding model to group stories | Approved 2026-12-31, waiting for outlets that allow it | PRJ-5628 |
| ADR-0011 | 2026-12-30 | Search recent stories in memory and older ones with FTS5 in a separate D1 database | Accepted | PRJ-6046, 6091 |
| ADR-0012 | 2026-12-30 | Run near each reader and read from the nearest copy of the database | Accepted | PRJ-6049 |
| ADR-0013 | 2026-12-30 | Edge cache for replies, D1 for saved rankings; no KV or Redis | Accepted | PRJ-6043 |
| ADR-0014 | 2026-12-30 | No vector database for now | Accepted | PRJ-6044 |
| ADR-0015 | 2026-12-30 | No Durable Objects for now; list of races and what stops them | Accepted | PRJ-6047 |
| ADR-0016 | 2026-12-30 | Stay on Cloudflare; 12-month cost against four alternatives | Accepted | PRJ-6104 |
| ADR-0017 | 2026-12-30 | What would make us leave each part of the current hosting, and where to | Accepted | PRJ-6145, PRJ-6143 |
| ADR-0018 | 2026-12-30 | No reader accounts; choices stay in the browser | Accepted | PRJ-6057 |
| ADR-0019 | 2026-12-30 | GDELT is off, and its data files are not read | Accepted | PRJ-5517, PRJ-5518 |

Future ADRs use `docs/adr/NNNN-slug.md`. Supersede, never delete. Humza-only decisions (domain, spend, legal contacts, public launch) are listed in [docs/product/OPEN_DECISIONS.md](../product/OPEN_DECISIONS.md).
