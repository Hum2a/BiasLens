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
- Only `http`/`https`; private/link-local IPs and metadata hosts blocked before and after redirects.
- Contact: placeholder pending Humza decision #6 (open decision list); contact page content will be updated when the legal/contact alias is nominated.

## Operator controls

- Disable a feed in the registry seed/D1 (`enabled=false`) or set kill switch; robots-disallowed paths are never fetched.
- For complaints/questions about crawling, contact the address above; we acknowledge within 2 business days and stop polling the affected source while investigating.
