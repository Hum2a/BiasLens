# ADR 0002 — Cloudflare-native stack for the v1 headline engine

- **Status:** Accepted for v1 (Humza may veto; recorded as recommended default)
- **Tickets:** PRJ-5399, PRJ-6036, PRJ-6037, PRJ-6038, PRJ-6039, PRJ-6040, PRJ-6041, PRJ-6042, PRJ-6045
- **Date:** 2026-12-28

## Context

The v1 workload is fetch-rank-serve for an agent-first headline engine, with a small human reader UI. Expected v1 scale is tens of sources polled every 5–15 minutes, a few thousand new items/day, and bursty read/MCP traffic when a meme lands. The standing constraint is **free tier first; no spend without Humza**.

The existing meme.humza.website is already a single Cloudflare Worker (static assets + REST + MCP + D1 + R2). Matching that architecture reduces the number of deploy surfaces, secrets and billing accounts to one vendor.

## Decision

| Area | Choice (v1) | Why | Rejected / deferred |
| --- | --- | --- | --- |
| Target architecture | **Cloudflare-native** single Worker | One origin for UI, REST, MCP, cron and queues; free allowances; global edge | Staying Vercel + Firebase (legacy, stale, two vendors); hybrid Python service (extra deploy/secret surface for no v1 need) |
| Frontend hosting | **Workers Static Assets** serving a Vite + React SPA | Same origin; no CORS; one deploy | Vercel (second vendor); Cloudflare Pages (extra project surface) |
| API runtime | **TypeScript + Hono on Workers** | Matches meme site; shared Zod schemas; fast cold start | Python/FastAPI (better NLP but v1 scoring is deterministic TS) |
| Primary DB | **D1 (SQLite)** | Free tier, SQL, FTS5 (not used, dropped in migration `0042`), easy backups/Time Travel | Neon/Turso (second account); Firebase (archived) |
| Object storage | **R2** for compressed raw fetch payloads and future owned assets | Content-addressed archive, free tier; no egress fees | Firebase Storage; S3 |
| Queueing | **Cloudflare Queues** for fetch/score fan-out; **D1 job table** fallback for local/dev | Decouples slow fetches; retries + DLQ | External broker (cost/complexity) |
| Scheduler | **Cron Triggers** (every 5–15 min) + scheduled queue consumers | No external cron, no GitHub Actions relying on schedule reliability | GitHub Actions cron (delays), external cron |
| AI access | **No paid AI in v1.** Deterministic scoring + extractive summaries; Workers AI optional behind a spend gate later | Zero spend; reproducible; no vendor lock-in | AI Gateway + Workers AI / direct provider APIs now (cost + approval required) |
| Vector store | **No vectors in v1.** SimHash/MinHash + token overlap + entity/time constraints | Good enough for same-story clustering at v1 volume; free; explainable | Vectorize/Meta AI embeddings can be a fast-follow after eval |

## Cost model against free tiers

Approximate monthly cost at zero paid add-ons (Cloudflare free allowances, checked 2026-12: Workers 100k req/day, D1 5M rows read/day + 100k rows written/day + 5 GB, R2 10 GB + Class A/B allowances, Queues 1M ops/month, Cron included). Verify current limits in the dashboard before scaling.

| Volume | Articles/month | Fetch + cron requests | D1 writes | D1 reads (rank/MCP/UI) | R2 raw archive (gz) | Est. cost |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1k articles/month | 1,000 | well under free | ~5k | well under free | < 5 MB | **$0** |
| 10k articles/month | 10,000 | under free | ~50k | < 1M | < 50 MB | **$0** |
| 100k articles/month | 100,000 | may exceed 100k req/day depending on cadence; batch fetches and cache | ~500k (spread across 30 days, ~17k/day) | cache feeds at edge; 1–5M/day | < 500 MB | **$0 on Workers Paid ($5/mo) if request cap exceeded; R2/D1 still within free** |

Cold start and cron limits: Workers cold starts are negligible for Hono; cron minimum granularity is 1 minute; wall-clock CPU limit fits fetch/parse if fetches are queued per source. Queue batch sizes and subrequest limits are respected (see PRD NFR). If v1 exceeds free tier, we stop and ask Humza before enabling paid plans.

## Consequences

- All new code is TypeScript with a single shared package of Zod contracts.
- Pipeline logic is pure/testable outside workerd; local dev uses Miniflare/Wrangler or the in-memory repository.
- No embeddings/vector DB or paid LLM in v1; ranking is deterministic and audit-friendly. Upgrades are gated by eval evidence and an approved spend estimate.
- Domain choice (`biaslens.humza.website` vs other) is a Humza decision and is tracked in [open decisions](../product/OPEN_DECISIONS.md); code is hostname-agnostic.
