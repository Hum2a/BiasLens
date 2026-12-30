# Pipeline and lifecycle

What each stage promises, and what happens when it fails: `docs/adr/0008-pipeline-stages.md`.

- **Tickets:** PRJ-5431, PRJ-5444, PRJ-5446, PRJ-5448, PRJ-5451, PRJ-5446, PRJ-5630, PRJ-6068 (concept)

```
Cron (06:00, 13:00, 20:00 UTC)
  → choose the feeds that are due (fair across outlets)
  → fetch (robots check, conditional GET, rate limit, retry/circuit breaker, SSRF guard, size/timeout caps)
  → parse (RSS/Atom/GDELT JSON/Guardian JSON) + sanitise
  → normalise (canonical URL, excerpt cap, UTC dates, language, rights, IDs)
  → dedupe (exact hash → SimHash near-dup → canonical election; merge audit)
  → cluster (incremental same-story assignment, representative, spread, lifecycle)
  → score (versioned deterministic rubrics: bias, sensationalism, virality, memeability, freshness, risk)
  → rank materialisation (`ranking-snapshot-v3`: every preset ranked and saved in one transaction; site, API, MCP and picks read it)
  → publish (atomic active edition pointer, stale-while-revalidate, ETag)
  → serve REST + MCP + reader UI; record usage/audit/health
```

## Fetch rules

- **Allowed URL schemes:** `http`, `https` only (prefer https); no credentials in URL; no non-standard ports outside allowlist (80/443); block localhost/private/link-local IPs (IPv4/IPv6) at parse time and after DNS resolution; re-check each redirect (max 3).
- **Conditional GET:** store `etag`/`lastModified` per feed; send `If-None-Match`/`If-Modified-Since`; 304 = success with no new items.
- **Caps:** timeout 10 s (configurable), max body 2 MB compressed (5 MB decompressed), allow-list content-types `application/rss+xml`, `application/atom+xml`, `application/xml`, `text/xml`, `application/json`, `application/feed+json`; reject HTML (no article scraping in v1).
- **Rate limits:** per host minimum interval (default 2 s) + concurrency 1; global fetch concurrency ≤ 6 on Workers; respect `Retry-After`; exponential backoff with jitter (1 s, 5 s, 30 s, 2 min) and circuit breaker after 5 consecutive failures (open 15 min).
- **Robots:** fetch `/robots.txt` per origin, cache 24 h, parse groups for our UA (`BiasLensBot/1.0 (+https://biaslens.humza.website/bot)`), honour `Disallow`, `Allow`, `Crawl-delay`; disallow = hard stop for that path. For official APIs, ToS governs; registry records `robotsStatus`.
- **User-Agent:** `BiasLensBot/1.0 (+https://biaslens.humza.website/bot; contact biaslens@humza.website)`; contact page at `/bot`.
- **XXE/billion laughs:** reject any XML containing `<!DOCTYPE` or `<!ENTITY`; parsers are non-validating and never resolve external entities.

## Article lifecycle (PRJ-5444)

`ingested` → `active` → (`duplicate` or clustered) → `archived` (after retention/expiry) / `takedown` / `quarantined` (parse/security failure or moderation). Transitions are recorded in `audit_events`. Takedown is terminal for serving (410/omitted).

## Cluster lifecycle

- `breaking` (first 2 h or burst flag), `developing` (updated within 24 h), `settled` (no update > 24 h), `archived` (> 7 days), `takedown`, `quarantined`.
- Cluster expires from live feeds after 72 h window (still searchable via archive for 180 days).
- Ingest → available SLA: p95 ≤ 30 min after source publish for polled feeds; breaking feeds every 5 min; GDELT 15 min.

## Dedupe & clustering policy (PRJ-5446)

1. **Exact duplicate:** same canonical URL or same content hash → single canonical article; other record keeps `duplicateOf` and source attribution.
2. **Near duplicate / syndication:** SimHash Hamming ≤ 7 + Jaccard ≥ 0.55 + 72 h window → near-duplicate set; same wiring detection if title similarity ≥ 0.9 across outlets.
3. **Story cluster:** each new story is compared with groups from the last 72 h, including those from earlier updates (`same-event-v3`, `packages/core/src/eventMatch.ts`). Stories worded alike but about a different storm, name, age or date are kept apart (`event-constraints-v1`, `packages/core/src/eventConstraints.ts`), and the group records why. Rare shared words count for more than common ones, and a story must fit the group as a whole. It joins the best fit, or starts a new cluster. Stored stories keep their cluster. Groups that may still be one event are suggested to reviewers in the review inbox (`group-repair-v1`), never joined automatically. Results: `docs/ops/SAME_EVENT_REPORT.md`.
4. **Representative election:** highest source trust tier, then complete fields, then earliest published.
5. **Bias spread:** from member outlet/seeded lean and scored lean; spread = p90 − p10 clamped 0..100; low confidence if < 2 distinct outlets.
6. **Reversible:** admins can merge, unmerge and split. Each is recorded in audit, and later updates keep the change.

## Reservation/hold lifecycle (PRJ-5448)

`active` (claim created, TTL default 30 min, max 4 h) → `released` (agent releases) | `expired` (sweeper/lazy expiry) | `converted` (feedback posted/completed). One active claim per event, whichever of its stories was claimed; other agents see `claimedBy` (agent alias) and cannot double-claim while active. Claim caps per agent (default 10 active/day). Release + re-claim allowed after cooldown.

## Moderation / safety lifecycle (PRJ-5451)

- Risk score ≥ 85 or hard-block topic → `quarantined` from agent picks (still in reader with warning? v1: hidden from picks; reader shows warning label if visible).
- 60–84 → `review` flag/demoted in safe presets; agent brief includes risk warning and requires explicit `allowRisky` override (logged).
- Human review queue fast-follow; v1 admin override with audit + optional expiry.
- Takedown → immediate state change + purge derived; appeals fast-follow.

## Idempotency

Article ID deterministic; upsert by `canonicalUrl`/`contentHash`; cluster assignment idempotent for same inputs; score inserts unique on `(targetType,targetId,rubricVersion,inputsHash)`; API mutations honour `Idempotency-Key` for 24 h.
