# Secrets inventory and handling

- **Ticket:** PRJ-6106 (supports PRJ-5866, 6107)
- **Status:** v1, 2026-12-28. No secret values in git, tickets, logs, screenshots or chat.

## Inventory (names only)

| Secret / config | Where stored | Used by | Rotation / notes |
| --- | --- | --- | --- |
| `API_KEYS_JSON` | Cloudflare Worker secret (or local `.dev.vars`/env) | Worker auth | Array of `{id,agent,hash,scopes,expiresAt?}` — hashes only when stored; issue via `npm run issue-key`; rotate with overlap (multiple active records), revoke by setting `revokedAt`/removing |
| `GUARDIAN_API_KEY` | Cloudflare secret / `.dev.vars` | Guardian Content API adapter | Optional; skip feed if absent; never logged; rotate at Guardian Open Platform; URLs containing api-key never logged |
| `CLOUDFLARE_API_TOKEN` | GitHub Actions secret (deploy workflow, fast-follow) | wrangler deploy | Scoped to Workers/D1/R2 for this account only; rotate on team change |
| `CLOUDFLARE_ACCOUNT_ID` | GitHub Actions variable (not secret) | wrangler | — |
| Neon connection (project `autumn-poetry-19145247`) | Cloudflare Hyperdrive config `biaslens-neon` (`b5874ba5086d40bcbd363675dcc816df`, binding `HYPERDRIVE`) only; optional Worker secret `NEON_DATABASE_URL` fallback | Ingestion runs only (3x/day) | Rotate with `NEON_API_KEY=... CLOUDFLARE_API_TOKEN=... npm run rotate:neon-connection` (resets the Neon role password and updates Hyperdrive, plus the Worker/GitHub secret if present). Never printed or committed. |
| D1/R2 bindings | Cloudflare Worker bindings (not secrets) | Worker | Access controlled by Cloudflare account |
| `ADMIN_TOKEN` | Not used in v1; admin via scoped API key | — | If added, hash-compare; never query param |
| `HANDOFF_LINK_SECRET` | Cloudflare Worker secret (or `.dev.vars`/env) | HMAC-SHA256 signing of short-lived meme-editor deep links (PRJ-5880) | Required in production; local fallback is flagged `devFallback: true` and must never be used in prod. Rotate on exposure (invalidates outstanding links only). `HANDOFF_LINK_TTL_MINUTES` optional (default 30, capped at handoff expiry) |
| `.dev.vars` / `.env` | Local machine only, gitignored | Local dev | Never commit; template `.env.example` only placeholders |

## Rules

1. Never commit plaintext keys. `.gitignore` excludes `.env`, `.dev.vars`, `*.pem`, `*.sqlite`, etc.; CI has a basic secret scan.
2. Keys in `Authorization: Bearer` header only — never URLs/query strings (exception: Guardian API requires `api-key` query param to Guardian itself; we never log the URL and error messages omit it).
3. API keys stored hashed (SHA-256) with public prefix only; plaintext shown once at issue (`scripts/issue-key.ts` prints once to operator's terminal; handoff via secure channel).
4. Logs redact/omit Authorization headers, tokens, cookies, raw secrets; errors return generic messages + request id.
5. Legacy secrets are compromised: Currents API key hard-coded in archived repo and Firebase web config in old client — revoke/rotate (Humza decision #4); no new code uses them.
6. Cloudflare/GitHub/Projects credentials are held by Humza/infra vault; agents never request or print them.

## Rotation runbook

**Overlap rotation API (PRJ-5860):** `POST /api/v1/admin/keys/:id/rotate` with `{ "graceSeconds": 3600, "expiresInDays": 90 }` (admin scope) creates a new key for the same agent/scopes, returns the new plaintext once, and keeps the old key valid only until `validUntil` (`now + graceSeconds`, capped at its existing expiry). `graceSeconds: 0` revokes the old key immediately. Rotating a revoked key returns 409; unknown key 404.

1. Issue/rotate key: store new plaintext via secure channel/secret manager only; record returned `new.id`/`prefix`.
2. Verify new key works (`GET /api/v1/claims/mine`); old key still works during grace window.
3. After grace ends old key returns 401 automatically; confirm with a test call.
4. Emergency revocation: `DELETE /api/v1/admin/keys/:id` (or `graceSeconds: 0` rotation) → 401 immediately; audit/rotate co-located secrets.
5. Revoke a leaked key immediately: set `revokedAt` (or delete row) → 401; rotate any co-located secrets; audit `fetch_attempts`/logs for misuse; record incident.

## Compromise steps

- Rotate `CLOUDFLARE_API_TOKEN`, `GUARDIAN_API_KEY`, all agent keys; inspect Cloudflare audit logs; disable Worker via rollback/kill switch if needed; notify per PRIVACY_DATA_MAP breach outline.

## `CLOUDFLARE_ANALYTICS_TOKEN` (Account-Wide D1 Usage Gate)

- **Purpose**: Scoped read-only Cloudflare API token (`biaslens-d1-analytics-read`, permission `Account Analytics Read` on account `e6d408ebc85e159e6e22ee963641d342`) used by the shared free-tier gate to read actual D1 reads/writes across every database on the account via Cloudflare GraphQL.
- **Where stored**: Worker secret `CLOUDFLARE_ANALYTICS_TOKEN` on `biaslens` (production), `biaslens-staging`, and `biaslens-preview`, plus GitHub Actions secret `CLOUDFLARE_ANALYTICS_TOKEN` on `Hum2a/BiasLens`.
- **Rotate**:
  ```bash
  npm run rotate:cloudflare-analytics-token
  # Dry run first:
  npm run rotate:cloudflare-analytics-token -- --dry-run
  ```
