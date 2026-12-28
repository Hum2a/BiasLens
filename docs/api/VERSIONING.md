# Versioning, changelog and compatibility matrix

- **Ticket:** PRJ-5919
- **Status:** v1.0.0, 2026-12-28

## Versioned surfaces

| Surface | Current | Policy |
| --- | --- | --- |
| REST API | `/api/v1` | Path-major versioning. Additive changes allowed in v1; breaking changes require `/api/v2` with overlap + migration note (see AGENT_GUIDE versioning policy). |
| MCP tools | JSON-RPC `2025-06-18` (also accepts `2025-11-25` initialize) | Tool names stable; additive fields/optional args allowed; renames keep old name as alias ≥1 version (`reserve_story` → `claim_story`). Schema in `tools/list`. |
| `MemeBrief` contract | `1.0` (`contractVersion`) | Breaking schema changes require new contract version + migration note; handoff producer/consumer pin version. |
| Scoring rubrics | `scores-v1`, `lean-v1` | Changes bump version + `docs/legal/RANKING_CHANGELOG.md` + eval gate. |
| Presets | `presets-v1` | Weight changes bump `PRESET_VERSION` + changelog. |
| CLI | `biaslens-cli 1.0.0` (`--version`) | SemVer; breaking flags/commands = major, new commands/options = minor, fixes = patch. |
| TypeScript SDK | `SDK_VERSION = 1.0.0`, `SDK_API_VERSION = v1` | SemVer; tracks REST `/v1`; breaking request/response types = major, additive methods = minor. |
| D1 schema | `migrations/0001_init` + expand-contract | Additive columns/tables first; deploy compatible Worker; contract later. Never destructive in same deploy. |
| Archive | `legacy-2025-archive` tag / `archive/legacy-python-firebase` | Frozen; never modified. |

## Compatibility matrix (v1.0.0)

| Component | Requires API | Contract | Notes |
| --- | --- | --- | --- |
| `@biaslens/cli` 1.0.0 | `/api/v1` | MemeBrief 1.0 | Commands match REST parity docs; retries safe with Idempotency-Key. |
| `@biaslens/sdk` 1.0.0 | `/api/v1` | MemeBrief 1.0 | Supports `getStories`, `claimBatch`, admin key flows available via REST. |
| Meme site handoff | `/api/v1/handoff` or `getBrief` | MemeBrief 1.0 | Deep link opaque token; expires ≤6h; 410 when expired/takedown. |
| Reader UI | `/api/v1/feed`, `/health`, `/sources/health` | — | Static SPA; API additive changes only in v1. |

## Changelog

- **1.0.0 (2026-12-28):** initial new-build release — API `/v1` (REST + MCP), MemeBrief `1.0`, rubrics `scores-v1`/`lean-v1`, presets `presets-v1`, CLI 1.0.0, TS SDK 1.0.0, D1 schema `0001_init`.
- Process: every PR updates root `CHANGELOG.md` (Unreleased/next); deprecations announced in docs + `Sunset`/`Deprecation` headers ≥30 days ahead; release tags `vX.Y.Z` on master; never rewrite master history.
