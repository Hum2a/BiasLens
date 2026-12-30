# Notice-and-takedown / correction workflow

- **Ticket:** PRJ-6166 (also PRJ-6160, 6192 fast-follow)
- **Status:** v1 procedure; legal contact `biaslens@humza.website` (Humza decision 2026-12-28). Not legal advice.

## Who can submit

Publishers, rights-holders, individuals named in a story, or their authorised agents. Send to the legal contact at `biaslens@humza.website`.

## Required notice details

1. Claimant name, organisation (if any), contact email.
2. Exact BiasLens URL/story/cluster id and the original URL.
3. The material claimed to be infringing/unlawful and the basis (copyright, trademark, defamation, privacy, other law).
4. Good-faith statement and statement of accuracy under penalty of perjury (for formal copyright notices).
5. Physical/electronic signature.

## SLA and steps

| Step | Target | Action |
| --- | --- | --- |
| Acknowledge | 2 business days | Log ticket (private), assign owner, confirm receipt |
| Triage | 3 business days | Verify identity/ownership; check registry rights/licence; classify (copyright/defamation/privacy/trademark/other) |
| Interim action | Immediate if credible risk of harm or court order | Set `lifecycle = takedown`, stop serving, purge caches; disable source if systemic |
| Decision | 5 business days (faster where law requires) | Remove/purge or explain why not; record reason in moderation/audit log |
| Notify | With decision | Reply to claimant; if user/agent content involved and permissible, notify them |
| Appeal | 10 business days | Human review (Humza or delegate); restore only if justified; record outcome |

## Takedown actions

- Story/cluster: state `takedown` (API returns 410 / omitted from feeds), delete derived briefs/handoffs from cache, invalidate edge cache.
- Source: `enabled=false` + licence revoked, stop polling immediately, flag stored items for retention review.
- Agent key: revoke via `revokedAt` if abuse; record audit event.
- Retain minimal notice + decision record for 2 years (see RETENTION_POLICY.md); do not retain unnecessary claimant personal data.

## Counter-notice (copyright)

Forward valid counter-notice to original claimant; restore within 10–14 business days unless legal action notified, as required by applicable law. Repeat infringers: disable source/key.

## Corrections and bias-label appeals (fast-follow PRJ-6192)

Outlets can submit evidence about bias labels/ownership facts; review SLA 10 business days; label history and correction notes recorded in source registry audit; published correction note on cluster when material. Contact same legal inbox.

## Escalation

- Court order / law-enforcement request / credible threat: escalate to Humza immediately; preserve relevant logs (do not delete evidence).
- Defamation involving living person: pause memes/briefs for that cluster pending review.
- Status/transparency: quarterly counts of notices received/actioned/reversed published (fast-follow).

## Cached copies

Public pages are reused for up to 2 minutes, so reload the page after 2 minutes and check the removal then. If the database is down at the time, an older copy of a page can still show the item, up to 24 hours old. The first successful visit after it recovers replaces that copy, so check again then.
