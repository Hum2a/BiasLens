# Cloudflare cost model vs free-tier quotas (v1)

> **Out of date.** Written before launch, with 16 feeds updated every 10 minutes. The site now updates three times a day. For current prices and costs see [ADR 0016](../adr/0016-hosting-cost.md). For the limits in force see [COST_GUARDRAILS.md](COST_GUARDRAILS.md).

- **Ticket:** PRJ-6098 (with PRJ-6099, 6100, 6101, 6103, 6105)
- **Status:** 2026-12-28; verify live Cloudflare limits in dashboard (limits change). Assumptions: 16 enabled feeds, 10-min cron, ~350 raw items/run worst case, ~3k stored articles/day max, 30-day raw archive, 180-day articles, 365-day clusters/scores, 50 MCP calls/day/agent at v1.

## Model assumptions

| Driver | 1k articles/month | 10k articles/month | 100k articles/month |
| --- | ---: | ---: | ---: |
| Ingestion runs/day (10m cron) | 144 | 144 | 144 |
| Feed fetches/day (16 feeds, due scheduler ~2–4x/day each) | ~40–60 | ~40–60 | ~200+ |
| Workers requests/day (UI/MCP/API incl. cron) | ~1k | ~5k | ~50k |
| D1 rows read/day | ~20k | ~100k | ~1M |
| D1 rows written/day (articles+clusters+scores+attempts) | ~1k | ~5k | ~50k |
| D1 storage (articles 180d + clusters/scores 365d) | ~50 MB | ~400 MB | ~4 GB |
| R2 raw archive (gzip ~15KB/item, 30d) | ~15 MB | ~150 MB | ~1.5 GB |
| Queue ops/day | 0 (cron-direct) | 0 | optional (<1M/mo) |
| Workers AI / paid AI | **$0 (disabled)** | **$0 (disabled)** | **$0 (disabled)** |

## Per-service allowance and verdict

| Service | Free allowance (2026, approx.) | v1 usage at 100k articles/mo | Est. cost |
| --- | --- | --- | ---: |
| Workers requests | 100k/day | ~50k/day | $0 |
| Workers CPU/subrequests | 10ms CPU/req free; 50 subrequests/invocation | per-feed fetch sequential ≤16; within limits | $0 |
| D1 rows read | 5M/day | ~1M/day | $0 |
| D1 rows written | 100k/day | ~50k/day | $0 |
| D1 storage | 5 GB total | ~4 GB at 100k/mo unless retention tuned | $0 (watch; alert at 80%) |
| R2 storage | 10 GB-month | ~1.5 GB | $0 |
| R2 Class A/B ops | 1M/10M per month | well under | $0 |
| Queues | 1M ops/month | 0 (not used; D1 queue fallback only if enabled) | $0 |
| Cron Triggers | included | 144/day | $0 |
| Static Assets | included with Worker | small | $0 |
| Workers Logs | free retention allowance | low volume | $0 |
| Workers AI / AI Gateway | not used | **disabled** (`AI_SPEND_APPROVED=false`, cap 0) | $0 |

## Thresholds / control points

- **50/80/95% alerts** on rows read/written, storage, Workers requests (manual dashboard check v1; automated meter dashboard fast-follow). At ≥95%: enable kill switch for ingestion/writes, degrade gracefully, notify Humza; **do not upgrade** without approval.
- Write amplification: article upsert 1 write + cluster upsert + membership insert + fetch_attempt + score JSON inside article; ~5 writes/raw item; dedupe before insert; only due feeds fetched (ETag/304 reduces bytes, not D1 rows when no new items).
- **Scale triggers** (review architecture/cost before any spend): >80k Worker req/day sustained, >4M D1 rows read/day, >2k new items/day, D1 >4GB, R2 >8GB.
- **First paid upgrade if ever forced:** Workers Paid $5/mo (only with Humza written approval); alternatives evaluated in ADR 0002 (Vercel/Firebase/Neon/Fly/VPS rejected for v1 due multi-vendor/secret surface).
- Unit economics: at v1 each article costs fractions of a cent ($0 actual); if paid, budget target <$0.001/ranked story/day.

## Measurement

- Current: Worker `/api/v1/health/pipeline` + `sourceHealth` show ingestion volume; Cloudflare dashboard metrics for requests/D1/R2.
- Fast-follow: `docs/ops/COST_GUARDRAILS.md` dashboard, daily rollup table, budget headers (`CF-Ray`, usage analytics), alerting job.
