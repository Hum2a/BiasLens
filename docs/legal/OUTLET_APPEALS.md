# Outlet correction and bias-label appeal process (PRJ-6192)

- **Version:** `outlet-appeals-v1` (`packages/shared/src/outletAppeals.ts`, table `outlet_appeals` in migration `0021_outlet_appeals`).
- **Purpose:** verified outlets can dispute a bias label, ownership record, story inclusion or correction; each appeal has an evidence route, a published SLA, an admin decision with resolution notes, and visible label/correction history.

## Published SLA

- **Default SLA:** 120 hours (5 working days), configurable via `APPEAL_SLA_HOURS` (1–720). Published at `GET /api/v1/outlet-appeals/sla` with submission/tracking instructions, verification rule and allowed types/actions.
- Each appeal stores `slaDueAt = createdAt + slaHours`; responses include `sla { dueAt, met, overdue, hoursRemaining }` (`met: true/false` once decided; `overdue` true while unresolved past due).

## Verified contact route

`verifyOutletContact(sourceId, email, publishers, env)`:

1. `sourceId` must be a registry publisher.
2. Email must be syntactically valid; free-mail domains (gmail, yahoo, outlook, hotmail, icloud, proton, aol, …) are rejected.
3. Email domain must equal the publisher's registered homepage domain or be a subdomain of it (e.g. `editor@bbc.co.uk` for `bbc.co.uk`; `press@telegraph.co.uk` for `telegraph.co.uk`). Admin-approved alternate domains can be added via `OUTLET_CONTACT_DOMAINS` JSON map when a publisher changes domain.

## API flow

1. `POST /api/v1/outlet-appeals` (public, rate-limited) `{ sourceId, contactEmail, type: label|ownership|inclusion|correction, clusterId?, storyId?, statement (10–4000 chars), evidenceUrls? (≤10 https URLs) }` → 201 `{ appeal, sla, slaPolicy }`; unverified contact → `400 CONTACT_NOT_VERIFIED`; creates audit `outlet.appeal_submitted` (no raw email in audit meta).
2. `GET /api/v1/outlet-appeals/:id` — public status with masked contact domain and SLA state.
3. `GET /api/v1/admin/outlet-appeals?status=&sourceId=` — admin list (includes contact email + SLA).
4. `POST /api/v1/admin/outlet-appeals/:id/decide { action: correct|partially_correct|reject, resolution (min 10 chars) }` — admin decision; sets status (`resolved` or `rejected`), reviewer, `resolvedAt`, SLA met flag; audit `outlet.appeal_decided` with labelChanged + slaMet; duplicate decision → 409.
5. `GET /api/v1/outlet-appeals/history/:sourceId` — label/correction history: appeals with decisions, publisher corrections and audit trail of moderation decisions, label overrides and appeal decisions for the source.

## Verification

Tests simulate an outlet appeal drill: unverified/free-mail and mismatched domains rejected; verified BBC contact submits with evidence URLs; status pending within SLA; admin decides `correct` with resolution → status resolved, SLA met, labelChanged true, audit `outlet.appeal_decided`; history shows appeal + label change; SLA overdue state computed when clock passes due date; SLA endpoint published; docs present.
