# RUNBOOK: LLM provider outage and fallback ranking (PRJ-6214)

- **Runbook file:** `docs/ops/RUNBOOK_LLM_OUTAGE.md`

- **Code:** `assessLlmOutage`, `runLlmOutageDrill`, `resolveLlmFallbackPolicy` (`packages/shared/src/llmFallback.ts`, `llm-outage-fallback-v1`)
- **Drill:** `npm run llm:drill` (`scripts/llm-outage-drill.ts`); report `docs/ops/LLM_OUTAGE_DRILL_REPORT.md`
- **Policy:** v1 has **no paid LLM dependency** (`paidAiEnabledV1: false`, $0 spend); scoring/ranking/summaries are deterministic. An LLM provider outage therefore never blocks the core reader/API/MCP feed.

## Outage response

1. **Detect:** provider errors/timeouts/cost circuit breaker or elevated AI job failures; alert within `LLM_OUTAGE_ALERT_MINUTES` (default 10 min).
2. **Fallback:** switch to deterministic core ranking (`deterministic_core_ranking`); serve the core feed without agents; disable non-essential AI enrichment; stale-while-revalidate cached headlines where available.
3. **Stale AI content:** hide any stale AI-generated item that lacks a fresh explicit label (`STALE_AI_CONTENT_POLICY = hide_unlabelled_stale_ai_content`); never show unlabelled stale AI content as current. Labelled items may remain with their label.
4. **Agent tools:** core read/pick/rank and cached data remain available; AI-dependent optional tools are disabled/flagged rather than failing the whole API.
5. **Recover:** when the provider returns, require fresh labels before re-enabling AI-enriched items (`recoveryRequiresFreshLabel: true`), verify deterministic fallback comparisons, clear the outage banner, and record duration/impact in the incident log.
6. **Escalate:** operator/fairness reviewer review if outage > 60 min or any unlabelled stale content surfaced; update `docs/ops/OBSERVABILITY.md`/status page if public impact.

## Fallback drill

`runLlmOutageDrill({ coreHeadlines, staleAiItems })` simulates `providerOutage: true` and asserts:
- core feed items are served without agents (`coreFeedServed`, `noAgentDependency`),
- no unlabelled stale AI item remains visible (`staleUnlabelledHidden`).

**Tests:** `apps/api/test/feed-repair-llm-fallback.test.ts` checks pure assessment/drill, script JSON output and documentation.
