# Error tracking and PII scrubbing decision

- **Ticket:** PRJ-6122
- **Status:** v1 decision, 2026-12-28

## Decision (free tier first)

- **v1 error tracking = Cloudflare-native structured logs** (Workers Logs / Logpush free allowance) + `GET /api/v1/health`/`/health/pipeline` + synthetic checks. No paid Sentry plan.
- Optional fast-follow: Sentry free developer tier (5k events/mo) **only** for the Worker if Cloudflare logs prove insufficient, configured with `sendDefaultPii: false`, `beforeSend` scrubber, no request bodies/headers, and an approved DPA review. No paid upgrade without Humza.

## What we log

- Structured JSON only: `{ event, requestId, errorName, path }` on unexpected API errors; `{ event:"ingestion_run", ...summary }` / `{ event:"ingestion_error", errorName }` on cron. No stack strings containing request data, no Authorization headers, no query strings with API keys, no request bodies, no cookies.
- Request ID (`X-Request-Id`, UUID per request) lets operator correlate a user report with logs.
- Feed fetch errors stored as `errorClass`/generic message (host only; no secrets/URLs with key params).

## PII scrubbing rules (enforced by code + review)

1. Never log `Authorization`, `Cookie`, `Set-Cookie`, API keys, tokens, `api-key` query params, raw provider URLs with secrets.
2. Never log feedback `note` or `agentContext` bodies in error logs; notes stay in D1 feedback for operator review only.
3. Truncate/strip raw feed payload errors to error class + host; never log full HTML/XML bodies.
4. IP addresses: not logged by application; Cloudflare edge logs may include connection IP under Cloudflare's own retention/DPA — do not export or join IPs to analytics.
5. Before enabling any third-party tracker/Sentry: add `beforeSend` scrub of headers/query/body/email/IP and document in PRIVACY_DATA_MAP processors.

## Retention

- Application logs 30 days (scrubbed); `ingestion_runs`/`fetch_attempts` operational tables retained with DB (see RETENTION_POLICY.md). Alerts: see OBSERVABILITY.md severity/routing (P1/P2/P3) via Projects/operator, no paid paging in v1.
