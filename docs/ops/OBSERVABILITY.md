# Observability, metrics and alerting

- **Tickets:** PRJ-6116, PRJ-6117, PRJ-6120
- **Status:** v1, 2026-12-28; free-tier native only (no paid Sentry/APM unless approved)

## Logging

- API: every response carries `X-Request-Id`; unhandled errors log one structured JSON line `{event:"api_error", requestId, errorName, path}` without headers, query keys, tokens, IPs or request bodies.
- Ingestion: `FetchFeedResult` includes feedId, sourceId, status, httpStatus, latencyMs, items, errorClass, errorMessage (no keys/URLs with secrets); stored per attempt in `fetch_attempts` (D1) / `ingestion_runs`.
- Never log Authorization headers, API keys, `GUARDIAN_API_KEY` query params, or raw secrets. Error messages from Guardian never include the URL/query.
- Cloudflare Workers Logs/Logpush (free retention per plan) for edge logs; scrub before export.

## Health / status endpoint

`GET /api/v1/health` (and MCP `health_check`) returns: status, version, time, freshness `{latestFetchedAt, latestPublishedAt, lagMinutes, stale, targetMinutes:30}`, sources `{enabled, ok, registryErrors, registryWarnings}`, counts `{stories, clusters, activeClaims}`, killSwitches, mcpWritesEnabled. `GET /api/v1/status` alias. `GET /api/v1/sources` shows registry legal state.

**Source health dashboard (PRJ-6118):** `GET /api/v1/sources/health` + reader UI "Source health" view. Per feed: status `ok|degraded|down|stale|pending|disabled`, last success/error timestamps + error class, lag minutes, last items yield, consecutive failures, next due, licence/paywall, cadence/priority; counts of each status. Computed from persisted feed sync state.

**Pipeline metrics (PRJ-6119):** `GET /api/v1/health/pipeline` returns recent `ingestion_runs` (up to 20), last run, aggregate feeds attempted/ok/error, raw items, stories, clusters. v1 is cron-direct; queue fields are explicitly `used:false` (no external queue/DLQ) rather than fake numbers.

**Synthetic checks (PRJ-6121):** `npm run synthetic:checks -- --base https://biaslens.humza.website` checks homepage, `/api/v1/health`, OpenAPI, feed, search, MCP initialize + tools/list, `/security.txt`, and domain TLS certificate validity (>=7 days remaining). Workflow `.github/workflows/synthetic-checks.yml` is manual-dispatch until production is live; uncomment schedule (every 30 min) after deploy.

## SLOs / SLIs

| SLI | Target |
| --- | --- |
| Freshness lag p95 (polled feeds) | ≤ 30 min (breaking ≤ 10 min) |
| Stale feed: no success > 2× cadence (min 1h) | alert; > 6h = down |
| Read API availability | 99.5% monthly |
| API latency p95 cached / uncached | ≤ 300 ms / ≤ 800 ms |
| MCP pick compact p95 | ≤ 800 ms |
| Claim conflict error rate | monitor; no double-claims (unique index guarantees) |
| Pipeline run failure/staleness | alert if latestFetchedAt > 60 min or health degraded |

## Alerts (free-tier via GitHub issue/scheduled workflow or Cloudflare notifications; no paid paging)

| Severity | Trigger | Action |
| --- | --- | --- |
| P1 | Health endpoint down > 5 min; DB/auth failure; secrets exposed | Page operator (Humza) via Projects ping; rotate key if exposed; kill switch if needed |
| P1 | Source publishing illegal/paywalled full text or takedown breach | Disable source + purge; legal workflow |
| P2 | Freshness stale > 60 min; > 20% enabled feeds failing; circuit open for a source | Check feed health, disable broken feed, rerun ingestion |
| P2 | Risk/safety guardrail failure in eval (CI) | Block deploy; fix rubric before release |
| P3 | Free-tier quota 50/80/95% thresholds (requests/D1/R2/Queues) | Optimise/caching; at 95% or paid tier needed → ask Humza before spend |
| P3 | Claim quota/rate-limit spikes, error rate > 5% | Inspect logs by requestId; check abuse |

Runbooks: feed outage → check `/api/v1/health` + `fetch_attempts`, disable failing feed via registry PR, verify fixture/contract; provider outage → deterministic pipeline still ranks existing dataset, skip keyed adapters gracefully; data loss → see BACKUP_DR.md.

## Metrics (D1-derived, fast-follow counters)

- Ingestion: items/fetch, success rate, lag, parse errors, retry/429 counts.
- Ranking: stories ranked, risk exclusions/demotions, preset usage (no user identifiers).
- Agents: calls/day, pick→claim conversion, feedback by reason, active claims (alias only).
- Cost: requests/day, D1 rows read/written, R2 bytes vs free caps (dashboard fast-follow).
- Fairness: exposure share by source lean/topic/geography (audit report).
