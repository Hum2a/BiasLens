# Runbook: breach detection, notification and user communication (PRJ-6177)

- **Versions:** `breach-response-v1` (`packages/shared/src/breach.ts`), incident communication workflow `/api/v1/admin/incidents` (type `breach`, approval chain `security_lead → legal → comms_lead`), status page `/status`.
- **Hard clock:** ICO notification within **72 hours** of awareness when likely risk to individuals; internal notification/ICO/user-notification **decision within 4 hours** of detection. Roles: `security_lead`, `legal`, `comms_lead`, `incident_commander`.

## 1. Detection alerts

Treat as suspected breach if any of: unexpected/excessive API key use or privilege change (`GET /api/v1/admin/audit?action=…`), audit/cost anomaly (cost dashboard alerts, `api.call` spikes), failed auth spikes, exposed secret scanned in logs/repos, unexpected raw archive access, publisher/security researcher report, or lost credential. Open an incident immediately and record the **detection time** (`detectedAt`, UTC) — this starts the 4h decision and 72h ICO clocks.

## 2. Severity triage & notification decision (`assessBreach`)

Inputs: whether personal data is affected, credentials exposed, **political reading data** involved, encryption at rest, number of records, active exploitation, integrity compromised.

| Severity | When | ICO | Users |
| --- | --- | --- | --- |
| **sev1** | political reading data involved, active exploitation, unencrypted credentials, or ≥1000 records | notify within 72h | notify affected users without undue delay |
| **sev2** | possible risk to individuals (personal data affected unencrypted / integrity compromised / records >0) | notify within 72h | notify if high risk (political reading data / active exploitation / exposed credentials) |
| **sev3** | no confirmed personal-data risk | document decision, reassess | not required at triage |

`assessBreach(signals, now)` returns severity, `icoNotifiable`, `userNotificationRequired`, reasoning per decision, `decisionDueAt = detectedAt + 4h`, `icoDueAt = detectedAt + 72h`, roles/approval chain and the forensic preservation checklist.

## 3. Containment & forensic preservation

1. Preserve evidence **before** deleting/rotating: Cloudflare audit/Worker logs, D1 `audit_events`, R2 access logs, API key metadata, incident request IDs; snapshot D1 state using `createBackupSnapshot` and record the hash (chain of custody).
2. Rotate/revoke exposed credentials and restrict access; record rotation timestamps/scope.
3. Do not destroy evidence; keep evidence access restricted to security/legal.
4. Assess whether personal data, saved preferences, or political reading data may have been accessed; record facts and assumptions explicitly.

## 4. Templates (`BREACH_TEMPLATES` / `renderBreachTemplate`)

- `ico_notification` — ICO personal data breach notification draft (awareness time, summary, data categories, approximate individuals, likely consequences, measures, roles, request ID; legal approval required).
- `user_notification` — direct user notice (what happened, data involved, measures, user actions, contact).
- `internal_brief` — severity, request ID, data affected, containment, decision deadline, preservation checklist.
- `status_page_update` — public status page wording (no sensitive details), published via the `breach` incident approval chain on `/status`.

## 5. Tabletop drill

`npm run breach:drill -- --write docs/ops/BREACH_DRILL_REPORT.md` simulates a leaked API key + D1 backup containing political reading data: detection → containment/evidence preservation → triage → **legal decisions at t+45 min (≤4h target)** with ICO notifiable + user notification → template approval at t+75 min → ICO filing at t+90 min (inside 72h). Committed report: `docs/ops/BREACH_DRILL_REPORT.md` (**PASS**). Automated tests cover `assessBreach` triage branches (sev1/sev2/sev3, 72h/4h deadlines), template rendering with no leftover placeholders, and the tabletop CLI/draft documents.
