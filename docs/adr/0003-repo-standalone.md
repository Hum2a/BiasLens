# ADR 0003 — Standalone `Hum2a/BiasLens` service, consumed by meme via REST/MCP

- **Status:** Accepted for v1 (Humza may veto; recorded as recommended default)
- **Tickets:** PRJ-5400, PRJ-6124
- **Date:** 2026-12-28

## Decision

BiasLens stays a **standalone repository and service** (`Hum2a/BiasLens`), deployed as its own Cloudflare Worker. The meme site (`Hum2a/meme`, epic PRJ-4169) consumes it over versioned REST (`/api/v1/*`) and MCP (`/api/v1/mcp`). No BiasLens code is vendored into the meme repo in v1.

Repository layout: one npm-workspaces monorepo inside `Hum2a/BiasLens` (`apps/api`, `apps/web`, `packages/shared`, `packages/core`, `packages/ingestion`). We do not use pnpm/Turborepo in v1 because npm workspaces are already used by the meme repo and the task graph is small.

## Why

- **Release independence:** ingestion/ranking changes should not force a meme-site deploy, and meme rendering changes should not redeploy ingestion cron/queues.
- **Security boundary:** BiasLens needs its own API keys, queues, D1 and R2 bindings; keeping the repo separate keeps secrets and blast radius apart.
- **Reuse by other agents/projects:** a stable REST/MCP endpoint can serve other agents without importing code.
- **Clear ownership/CI:** one repo, one CI, one deploy; matches the existing project entry.

## Consequences

- Cross-repo contract is versioned: `/api/v1`, `MemeBrief v1`, additive changes only; breaking changes need a new version and a migration note.
- The handoff is a payload + deep link/status callback, not direct database access.
- The meme site calls BiasLens server-to-server with an agent API key; keys never appear in browser URLs. Deep links use short-lived signed tokens.
- Failure isolation: if BiasLens is down, the meme editor still works and agents can retry; handoffs are stored with status/pending retry.
