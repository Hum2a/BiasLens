# Status page & incident communication templates (PRJ-6217)

- **Versions:** `status-page-v1`, `incident-templates-v1` (`packages/shared/src/incidents.ts`, `apps/api/src/service.ts`, `apps/api/src/app.ts`, migration `0018_ownership_archive_cost_incidents`).

## Public status surface (live)

- **`GET /status`** — HTML status page (worker-first route in `wrangler.toml`): overall state (`operational` / `degraded` / `outage`), component list (API & MCP, Feed ingestion, Data freshness, Source registry), active incidents with published updates only, recent updates, contact email and RSS link. Cache `max-age=10, stale-while-revalidate=30`.
- **`GET /api/v1/status/incidents`** — JSON payload with `version`, `status`, `statusLabel`, `components`, `activeIncidents`, `recentUpdates` (approvals included), `counts`, `templates` and contact.
- **`GET /status.xml`** — RSS 2.0 feed of published incident updates for subscribers.
- Existing `GET /api/v1/health` and `GET /api/v1/status` (health JSON) are unchanged.

## Incident types, templates & approval chain

| Type | Use when | Approval chain (all required before publishing) | Default severity | Channels |
| --- | --- | --- | --- | --- |
| `outage` | API, ingestion or site unavailable/degraded | `incident_commander` → `comms_lead` | sev2 | status page, email, social |
| `correction` | Wrong/missing bias label, cluster, summary or score | `editor` → `comms_lead` | sev3 | status page, corrections feed, email |
| `breach` | Credentials, personal data or service integrity compromise | `security_lead` → `legal` → `comms_lead` | sev1 | status page, email, regulator if required, security.txt |
| `moderation_error` | Item wrongly quarantined/taken down/blocked/left up | `editor` → `trust_safety_lead` | sev2 | status page, corrections feed, email |

Each type ships three templates (`initial`, `update`, `resolution`) with subject + message placeholders (`{title}`, `{affected}`, `{severity}`, `{details}`) rendered by `renderIncidentTemplate`. Target publish time for every incident type is **< 30 minutes** (`INCIDENT_DRILL_TARGET_MINUTES = 30`).

## Approval workflow (admin scope only)

1. `POST /api/v1/admin/incidents` `{ type, title, severity?, status?, affected?, summary?, details?, message? }` — creates the incident and a **draft** initial update (`publishState: "pending_approval"`, no approvals). The draft is never shown publicly.
2. `POST /api/v1/admin/incidents/:id/updates` `{ status?, details?, message? }` — adds another draft update (`monitoring`, `resolved`, etc.); message is rendered from the matching template when omitted.
3. `POST /api/v1/admin/incidents/:id/updates/:updateId/approve` `{ role, approver?, note? }` — records one required role's approval; unknown role → 400, already-approved role → 409, already-published update → 409. When every role in the incident's approval chain has approved, the update is published atomically (`publishedAt` set), the incident status/resolvedAt updates, and audit events `incident.created` / `incident.update_published` are written.
4. `GET /api/v1/admin/incidents` and `GET /api/v1/admin/incidents/:id` — full drafts + approvals + pending update ids for operators.
5. Public responses only include `publishState === "published"` updates. An open incident marks the status page degraded (sev1 outage → outage); when all incidents are resolved/approved, the page returns to operational.

## Drill

`npm run status:drill -- --type outage|correction|breach|moderation_error [--json] [--write docs/ops/STATUS_DRILL_REPORT.md]` simulates report → template draft → each approval role → publish and computes elapsed minutes. The committed drill report (`docs/ops/STATUS_DRILL_REPORT.md`) shows the outage drill published in **7 minutes**, passing the `<30 minutes` target; tests also run the breach drill via the script and assert `withinTarget: true`, and validate templates for every type and incident type.

## Tests

`apps/api/test/ownership-archive-cost-incidents-vulns.test.ts` verifies templates/chains/placeholders/drill, `/status` HTML, `/status.xml` RSS and `/api/v1/status/incidents` JSON, admin-only creation and approvals, wrong-role/duplicate/published errors, draft non-publication, publication of approved updates with approvals listed, resolved incident returning the status page to operational, and audit trail entries.
