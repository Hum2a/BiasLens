# Non-functional requirements & operational requirements

- **Tickets:** PRJ-5432, PRJ-5440, PRJ-5442, PRJ-6117 (baseline)
- **Status:** v1 targets, 2026-12-28

## Freshness SLO

- Polled RSS/Atom feeds: p95 lag from publisher timestamp to available ≤ **30 min** (breaking feeds ≤ 10 min; standard ≤ 60 min).
- GDELT: ≤ 30 min after GDELT publishes (poll every 15 min).
- Guardian: ≤ 15 min (poll every 10 min).
- Staleness alarm: any enabled feed with no successful fetch > 2× cadence (min 1 h) is `stale`; > 6 h `down`.

## Availability & latency

- Target availability 99.5% monthly for read API/UI/MCP (Workers edge).
- API p95: cached feed ≤ 300 ms; uncached read ≤ 800 ms; writes (claim/feedback) ≤ 500 ms.
- MCP compact pick p95 ≤ 800 ms; full ≤ 1.5 s.
- UI LCP ≤ 2.5 s on 4G mid-tier; initial JS ≤ 180 KB gzip target; feed rendered from single cached API call + skeleton.

## Correctness & determinism

- Same input + rubric version → same score/rank (deterministic, no LLM in v1).
- Idempotent ingestion and mutations; no duplicate active claims per story; retries safe.
- All timestamps UTC ISO-8601; reject/flag invalid dates.

## Security & privacy

- TLS only; HSTS; CSP; no secrets in client bundle/logs/URLs; API keys hashed; SSRF/XXE protections; sanitise all feed text before render (React escapes; no `dangerouslySetInnerHTML`).
- Data minimisation: metadata only; no accounts/profiles in v1; logs PII-scrubbed 30 days.
- Rate limits: per-IP read 120/min (edge/cache), per-key writes 60/min, claims 20/min, feedback 60/min; quotas per key configurable.
- CORS: allow same-origin UI and configured agent origins (`ALLOWED_ORIGINS`); `OPTIONS` handled; no wildcard with credentials.

## Operability

- Structured JSON logs with `requestId`; `/api/v1/health` and `/api/v1/status` (freshness, source health, last run, counts, kill switches); `/api/v1/openapi.json`; `/llms.txt` quickstart.
- Kill switches: `INGESTION_ENABLED`, `MCP_WRITES_ENABLED`, `PRESET_BLOCKLIST`, `SOURCE_DISABLE` via env/config; admin endpoint `/api/v1/admin/kill` with admin token.
- Health metrics: per-source last success, lag, items, parse errors, http error counts; pipeline run stats; queue/DLQ; claim counts; feedback reasons; cost meter (requests/rows/bytes vs free caps) fast-follow.

## Free-tier budget guardrails

- Workers: < 100k req/day target; D1: < 100k writes/day, < 5M reads/day; R2 < 10 GB; Queues < 1M ops/month.
- Batch reads/writes; cache feed responses at edge (`Cache-Control: public, max-age=30, stale-while-revalidate=60`); avoid per-request D1 scans; purge retention.
- Alerts at 50/80/95% of estimated free caps (log warnings; admin status surfaces flags). No paid upgrade without Humza.

## Accessibility (reader UI)

- WCAG 2.2 AA for core flows: keyboard navigable, visible focus, semantic landmarks, alt text/aria labels for spectrum (text equivalent), contrast ≥ 4.5:1, colour-blind-safe spectrum palette (not red/green alone), reduced-motion support, 400% zoom reflow.

## Backup & recovery

- D1 Time Travel + nightly export to R2 (fast-follow automation); R2 versioning; restore drill before public launch.
- RTO 4 h / RPO 24 h for v1 (small dataset); seed registry and config in git.
