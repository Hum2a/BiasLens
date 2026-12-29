# Crawler / bot identity and contact

- **Tickets:** PRJ-6162, PRJ-5511 (contact page served in v1 at `/bot`)
- **User-Agent:** `BiasLensBot/1.0 (+https://biaslens.humza.website/bot)`
- **Source:** `USER_AGENT` in `packages/shared/src/seeds.ts`

## What the bot fetches

- Public RSS/Atom feed URLs and official news APIs recorded in `data/source-registry.seed.json` for enabled feeds only.
- `robots.txt` per origin before RSS/Atom fetches (cached 24 h; honours disallow, allow, crawl-delay; fails closed on errors).
- **Never:** article pages/full text, paywalled content, login/consent walls, archive mirrors, social media scraping, or publisher images.

## Behaviour

- Per-host minimum interval 2 s, concurrency ≤ 2 in v1; conditional GET (ETag/Last-Modified); timeout 10 s; max response 2 MB; max 3 redirects with SSRF re-validation; retries with exponential backoff and jitter; circuit breaker after 5 consecutive failures (15 min open).
- Only `http`/`https`; private/link-local IPs and metadata hosts blocked before and after redirects. Hostnames are also DNS-validated via DNS-over-HTTPS (`A`/`AAAA`, fail-closed, per attempt and redirect hop) to block hosts resolving to private ranges and DNS rebinding; redirect chains are tracked and secret query values redacted (PRJ-5613, PRJ-5505; `docs/ops/FETCHER_SECURITY_REVIEW.md`, `docs/ops/FEED_URL_CANONICALISATION.md`).
- Contact: `biaslens@humza.website` (Humza decision 2026-12-28; mailbox setup is an operator step).

## Operator controls

- Disable a feed in the registry seed/D1 (`enabled=false`) or set kill switch; robots-disallowed paths are never fetched.
- For complaints/questions about crawling, contact `biaslens@humza.website`; we acknowledge within 2 business days and stop polling the affected source while investigating.
