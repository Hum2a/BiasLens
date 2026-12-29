# Offline sandbox / mock server for agent development (PRJ-5934)

- **Code:** `apps/api/src/sandbox.ts` (`createSandbox`, `buildSandboxPipeline`, `SANDBOX_DEMO_KEYS`), CLI `scripts/mock-server.ts` (`npm run mock:server`).
- **Purpose:** let agents and integrators develop and run contract tests offline against the same REST + MCP core tools as the real Worker, with deterministic fixture stories, claims, handoffs, feedback and sample errors — no network, no paid spend, no production keys.

## Run it

```bash
npm run mock:server            # http://localhost:8787 (PORT=... to change)
# read/pick/rank/MCP read tools work without a key; write tools need a demo key below
```

- Seed data: `fixtures/rss/bbc-world.xml`, `fixtures/rss/guardian-atom.xml`, `fixtures/gdelt.json` (fictional, dated 2026-12-28; 18 stories / 12 clusters via `buildSandboxPipeline`).
- The in-process handle `createSandbox()` returns `{ app, req, store, pipeline, keys, now, env, note }`; `req(method, path, { key, body, headers })` returns `{ status, json, text }` for tests/examples.
- Fresh sandbox per scenario: claims/handoffs/feedback are in-memory and reset when a new sandbox is created.

## Demo keys (public, dev-only, never valid in production)

| Key | Agent | Scopes |
| --- | --- | --- |
| `bl_live_snd1_sandbox_admin_0001` | `opencode` | `admin`, `stories:read` |
| `bl_live_snd2_sandbox_agent_0002` | `meme-agent` | `stories:read`, `stories:claim`, `feedback:write`, `handoff:write` |
| `bl_live_snd3_sandbox_other_0003` | `other-agent` | `stories:read`, `stories:claim`, `handoff:write` |
| `bl_live_snd4_sandbox_reader_0004` | `reader` | `stories:read` |

Use `Authorization: Bearer <key>`. (Prefixes are unique per key; the first 12 characters are the lookup prefix.)

## Core tool surface exercised by the shared contract suite

- **REST:** `GET /api/v1/health`, `GET /api/v1/openapi.json`, `POST /api/v1/pick`, `GET /api/v1/stories`, `GET /api/v1/stories/:id`, `POST /api/v1/stories/:id/claim`, `POST /api/v1/handoff`, `GET /api/v1/handoffs/:id`, `PATCH /api/v1/handoffs/:id/caption`, `GET /api/v1/handoffs/:id/link`, `POST /api/v1/feedback`, `POST /api/v1/captions/validate`, `GET /api/v1/admin/review`, `POST /api/v1/admin/review/:clusterId`, `GET /api/v1/admin/audit`.
- **MCP:** `POST /api/v1/mcp` `initialize`, `tools/list`, `tools/call` for `pick_for_meme`, `search_stories`, `get_story`, `claim_story`/`reserve_story`, `list_my_claims`, `submit_feedback`, `health_check`.
- **Errors:** missing/invalid key -> `401 UNAUTHORIZED`, missing scope/other agent -> `403 FORBIDDEN_SCOPE`, claim conflict -> `409 CLAIM_CONFLICT`, unknown story -> `404 NOT_FOUND`, malformed body -> `400 VALIDATION_ERROR` (problem+json on REST; `{ error: problem }` / `isError: true` in MCP tool results).

## Contract parity test

`apps/api/test/agent-sandbox-auth-handbook.test.ts` runs the **same shared contract suite** (`runCoreContract`) against both:
1. a real `createApp` Worker app seeded with fresh fixture stores and keys, and
2. the mock `createSandbox()` app,

and asserts the normalized outcomes are equal (same statuses, story/headline/caption/claim/handoff/feedback/audit shapes). Any drift between mock and real server fails CI.

## Limitations vs production

- No network ingestion, no D1/R2/Queues/Cloudflare bindings, no cron; fixture stories only.
- Rate limits are disabled by default (`RATE_LIMIT_DISABLED=1`) so tests/examples run quickly; set env to exercise limits.
- Handoff deep-link signing uses a sandbox-only dev secret; tokens are not valid against production.
- Demo keys are public and dev-only; never reuse them or copy them into production `API_KEYS_JSON`.
