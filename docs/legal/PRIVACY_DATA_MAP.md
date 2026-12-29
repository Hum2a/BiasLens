# Privacy data map and GDPR record (v1)

- **Ticket:** PRJ-6170 (also supports PRJ-6115, 6172)
- **Status:** Engineering draft 2026-12-28; not legal advice. Privacy contact: `biaslens@humza.website` (Humza decision 2026-12-28).

## Principles

- **Data minimisation:** v1 has no human accounts, no advertising, no political-opinion profiling, no cross-site tracking. We store news metadata and technical operation records only.
- **No political-opinion profiling:** ranking is non-personalised by default; no user political profile is inferred or stored. Agents are identified by API key ID/alias only.
- **Metadata only:** no full article text; excerpts ≤280 chars (publisher content is processed under the public-task/contract bases recorded below and source terms).

## Processing activities

| Activity | Personal data | Purpose | Lawful basis (recommended) | Retention | Processors |
| --- | --- | --- | --- | --- | --- |
| Serving reader UI/API/MCP | Request IP (processed transiently at edge), request ID, user-agent; API key ID/agent alias for writes | Security, rate limiting, debugging, quotas | Legitimate interests (service security/operations) | IP not stored in app DB; logs 30 days (scrubbed) | Cloudflare (Workers/D1/R2/Queues/Logs) |
| API keys / agent identities | Key hash + prefix, agent alias, scopes, timestamps | Authentication, authorisation, audit | Contract / legitimate interests | Life of key + 90 days audit | Cloudflare D1 |
| Claims & feedback | Agent alias, story ID, intent, timestamps, optional posted URL | Prevent duplicate/conflicting picks, quality metrics | Legitimate interests / contract | 180 days claims; 365 days feedback | Cloudflare D1 |
| Source content metadata | Publisher/author bylines (public professional data), headline, URL, timestamps | News discovery & attribution | Legitimate interests / public task (journalism/reader context); source terms | Articles 180 days; raw archive 30 days; clusters/scores 365 days | Cloudflare D1/R2 |
| Reader reports | Optional free text, which could include personal information the reader typed | Check and fix problems, appeals | Legitimate interests | 365 days | Cloudflare D1 |
| Moderation/takedown records | Claimant contact details (if provided), URLs, decision | Legal compliance, appeals | Legal obligation / legitimate interests | 2 years | Cloudflare D1 / legal mailbox |
| Aggregate metrics | Counts (no identifiers) | Product improvement | Legitimate interests | 365 days | Cloudflare analytics/D1 |

No special-category data is intentionally processed. Do not send personal data in `note`/`agentContext` fields; operators may redact.

## Data subject rights (DSAR)

- v1: no human accounts; the only personal data likely held is an agent owner's key metadata or a takedown contact. Requests can be sent to the privacy contact `biaslens@humza.website`. We aim to respond within 1 month.
- Erasure: revoke/delete API key row (hash) and feedback/claims tied to that agent alias on request; retain minimal audit/takedown records where legally required.
- Export: JSON export of key metadata/claims/feedback available to operator on request.
- No automated decision-making with legal effect; bias/risk scores do not make decisions about individuals — they flag stories for human/agent review. Risk flags for defamation etc. are safety aids, not determinations of guilt.

## International transfers

Cloudflare processes data in its global network; see Cloudflare DPA/SCCs. Where the UK/EU transfer rules apply, rely on Cloudflare's DPA and UK Addendum/SCCs.

## Processors / subprocessors

| Processor | Service | Data | Region / notes |
| --- | --- | --- | --- |
| Cloudflare | Workers, D1, R2, Queues, Cron, logs | All service data | Global edge; free tier; DPA available |
| GitHub | Source code, issues/PRs | Public code/PR metadata; no secrets | n/a |
| Projects (projects.humza.website) | Ticket management | Task text/ticket links; never secrets | Internal |
| Meme site (`meme.humza.website`) | Handoff target | Handoff briefs/provenance | Same operator |
| Guardian Content API (optional) | Source API | Query terms (no user data) | Only if key enabled |

No advertising/analytics trackers in v1. If privacy-respecting analytics is added later, it must be aggregate/cookieless with a PECR/GDPR review.

## Security measures

TLS/HSTS, CSP, hashed API keys, least-privilege scopes, SSRF/XXE guards, input sanitisation, audit logs, secret rotation runbook, least-privilege Cloudflare bindings, no secrets in git. See [SECURITY.md](../../SECURITY.md) and [NFR](../architecture/NFR.md).

## Breach response (outline)

Detect → contain (revoke keys/rotate secrets, disable route/source) → assess risk → notify ICO within 72 h if required and affected individuals if high risk → record in incident log (template fast-follow).
