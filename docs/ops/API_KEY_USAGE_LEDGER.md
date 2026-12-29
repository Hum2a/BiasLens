# API/MCP key management and usage ledger (PRJ-5864, PRJ-6058)

- **Version:** ledger `api-key-usage-v1` (`packages/shared/src/apiKeyUsage.ts`); migration `0029_api_key_usage_ledger`.
- **Scope:** scoped, expiring, revocable keys for agent/API/MCP clients plus a per-key daily usage ledger and admin key-management API. Key hashes/plaintext are never listed, exported or logged.

## Key data model

`api_keys` (existing `key_id`, `key_prefix`, `key_hash`, `agent`, `scopes_json`, `created_at`, `expires_at`, `revoked_at`, `profile_json`) plus **`label TEXT`** (admin-assigned human label, max 80 chars, never secret). `api_key_usage` stores one row per `(key_id, day UTC)`:

| Column | Meaning |
| --- | --- |
| `key_id` | key record id (not prefix/hash) |
| `agent` | owning agent |
| `day` | UTC day `YYYY-MM-DD` |
| `requests` | authenticated `/api/v1` requests counted (read + write) |
| `write_requests` | subset of requests with method other than GET/HEAD/OPTIONS |
| `last_used_at` | latest ISO timestamp seen that day |

`ApiKeyRecord` includes optional `label`; `AuthContext` carries `keyId`/`scopes`/`profile`. Allowed scopes remain `ALL_SCOPES` in `apps/api/src/auth.ts`: `stories:read`, `stories:claim`, `feedback:write`, `handoff:write`, `subscriptions:write`, `admin`. Plaintext keys are returned once on issue/rotate, stored only as SHA-256 hash + public 12-char prefix lookup.

## Usage recording

API middleware (`apps/api/src/app.ts`) records one usage increment per authenticated `/api/v1` request (after auth resolves the key via `authOf`), including read and admin calls; unauthenticated requests are not attached to any key. Ledger write failures are caught and never break the API response. Recording is additive: increments `requests`/`write_requests` and `lastUsedAt` for the current UTC day. Helper functions `summariseApiKeyUsage(records, { now, windowDays })` and `filterApiKeyUsage(records, { keyId, agent, fromDay, toDay })` produce totals (`totalRequests`, `readRequests`, `writeRequests`, `daysActive`, `firstUsedAt`, `lastUsedAt`, `last7DaysRequests`) and sorted `byDay[]`.

## Admin API (admin scope; anonymous 401, non-admin 403)

| Endpoint | Behaviour |
| --- | --- |
| `POST /api/v1/admin/keys` | Issue scoped key (`agent`, `scopes` from `ALL_SCOPES`, optional `expiresInDays`, `label`, `profile`); plaintext returned once; audit `key.issue` (includes label/profile) |
| `GET /api/v1/admin/keys` | List key metadata (id/prefix/agent/label/scopes/profile/created/expires/revoked/active) **without hash/plaintext**; includes `usage { totalRequests, writeRequests, daysActive, lastUsedAt, last7DaysRequests }` per key; returns `usageVersion` |
| `GET /api/v1/admin/keys/:id/usage?days=30` | Per-key usage ledger window (clamped 1..365, default 30; non-numeric falls back to 30): key metadata, window `{days, fromDay, toDay}`, summary (incl. `last7DaysRequests`, `byDay`) and `daily[]`; 404 unknown key; admin only. `:id` accepts key id or prefix |
| `POST /api/v1/admin/keys/:id/rotate` | Rotate key with optional `graceSeconds` (0..86400, default 3600) + `expiresInDays`; new key inherits agent/scopes/profile/**label**; old key valid until grace expiry or revoked immediately; audit `key.rotate`; plaintext returned once |
| `DELETE /api/v1/admin/keys/:id` | Revoke key (idempotent `alreadyRevoked`); audit `key.revoke`; revoked key rejected with 401 after revocation |

## Free-tier / security notes

- $0 paid dependencies; ledger is one D1 UPSERT per authenticated request (bounded free-tier writes; monitor `/api/v1/admin/usage/headroom`).
- No key secret, hash, query string or body is stored in usage rows; key management responses exclude hash/plaintext except the one-time issue/rotate `plaintextKey`.
- Key issue/rotate/revoke are admin-only audited actions; MFA/SSO for admin humans is tracked separately in ADR 0006/PRJ-6201.
- Known gaps: usage counts are per key/day (no per-endpoint breakdown in D1; audit `api.call` covers mutating calls by request id); D1 rows are retained with the key lifecycle (retention sweep can prune via DSAR/retention work).
- **Tests:** `apps/api/test/admin-key-usage-ledger.test.ts` covers pure summaries/filter/window, issue/list label+usage, ledger read/write counts via authenticated calls, usage endpoint auth/validation/window clamp, rotation label inheritance, revoke audit, docs/migration contract.
