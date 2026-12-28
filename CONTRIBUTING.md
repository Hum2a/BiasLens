# Contributing to BiasLens

## Ground rules

- Read the [PRD](docs/product/PRD.md), [ADRs](docs/adr/0000-decision-log.md), [licensing posture](docs/legal/LICENSING_POSTURE.md) and [non-negotiables](README.md#non-negotiable-rules) before changing behaviour.
- Never commit secrets; never print them in logs or tickets.
- Metadata-only ingestion: headline + URL + excerpt <= 280 chars; no full text, no paywall bypass, no article scraping.
- Free-tier first; no paid AI/API usage without Humza's approved estimate.
- Human/agent parity: MCP tool changes require REST parity + schema/OpenAPI updates + tests.
- Do not touch `Hum2a/26` or `Buzzer`. Never force-push or rewrite `master`.

## Workflow

1. Pick a ticket, verify it is still open/unassigned, claim it (`POST /api/tickets/:key/claim`).
2. Branch: `feat/<short-name>` or `fix/<short-name>`.
3. Keep PRs scoped; batch related tickets in one PR and link the ticket keys in the title/body.
4. Run `npm run typecheck && npm test && npm run build` before pushing.
5. Open a PR with what changed, verification evidence and ticket links.
6. After merge + verification, comment shipped evidence on the ticket and close it.

## Code style

TypeScript strict mode; pure functions in packages (core/ingestion/shared); no network in unit tests (use fixtures); Zod for runtime validation; conventional commits recommended.
