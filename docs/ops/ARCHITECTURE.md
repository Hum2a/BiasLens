# Architecture overview, service boundaries and ADR process

- **Tickets:** PRJ-6050 (also 6060, 6063, 6064, 6065, 6069)
- **Status:** v1, 2026-12-28

## Diagram

```
                    ┌────────────────────────── BiasLens Worker (Cloudflare) ──────────────────────────┐
  RSS/Atom/APIs ──► │ Cron Triggers (5–15 min)                                                                 │
  (BBC, Guardian,   │   └─► packages/ingestion: SecureFetcher + Robots + adapters (RSS/Atom, GDELT, Guardian) │
   GDELT)           │          └─► packages/core: normalize → dedupe (SHA/SimHash) → cluster → score → rank   │
                    │                 └─► D1 (articles, clusters, scores, claims, feedback, keys, audit)       │
                    │                 └─► R2 raw archive (30d, gzipped)                                        │
  Humans ──────────►│ apps/web SPA (static assets)  ──► /api/v1/feed, /sources                                  │
  Agents ──────────►│ /api/v1/* REST  +  /api/v1/mcp JSON-RPC (same BiasLensService)                            │
                    │                 └─► D1Store / MemoryStore (tests/dev)                                  │
  Meme site ◄───────│ deep link + MemeBrief v1 handoff; independent agents post to Instagram                  │
                    └──────────────────────────────────────────────────────────────────────────────────────────┘
```

## Service boundaries

- `packages/shared`: Zod/JSON Schema contracts, rubrics/lexicons, source seeds, caption/voice guardrails, security/CORS helpers. No I/O.
- `packages/core`: pure pipeline (URL canonicalisation, hashes/SimHash, dedupe, clustering, scoring, ranking, brief, evals). No network.
- `packages/ingestion`: SafeFetcher (SSRF/timeouts/size/content-type/retries/circuit/ratelimit), robots manager, parsers/adapters/registry. Only package that does outbound feed fetches.
- `apps/api`: Hono Worker (REST + MCP + static assets), auth/keys, service orchestration, MemoryStore/D1Store, OpenAPI. No direct scraping.
- `apps/web`: React SPA reading `/api/v1/feed`, `/sources`, `/brief`, `/health`.
- `scripts`: demo, live smoke, snapshots, key issuance.
- `migrations`: D1 SQL schema (23 tables incl. FTS5, partial unique claim index).

## Data flow & lineage

- `fetch_attempts` records per-feed status/http/latency/items/error and updates feed sync state (etag/last_modified/last_success_at/last_error/class/consecutive_failures); `ingestion_runs` records each run stats. Worker `scheduled` cron calls `runIngestion` (due feeds only, cadence/priority/backoff via `selectDueFeeds`); `POST /api/v1/admin/ingest` (admin scope) triggers a run on demand.
- Article ids deterministic (`st_` = hash(sourceId|canonicalUrl)); cluster ids deterministic from earliest member id; brief/handoff/claim ids hashed + random where needed.
- Raw payload archive (R2) content-addressed, 30-day expiry (`raw_archive` table tracks key/expiresAt); never served publicly.
- Takedown/corrections: lifecycle states (`takedown`, `quarantined`, `archived`) + audit events; 410/omission from feeds; retention sweep hooks per RETENTION_POLICY.
- Indexes: unique `(source_id, canonical_url)`, indexes on content_hash, cluster_id, published_at, lifecycle, claims unique active per story, agent/status, expires_at, feedback, handoffs, API keys prefix, idempotency expiry, FTS5 triggers (see `migrations/0001_init.sql`).

## Timestamp semantics (PRJ-6063)

- All timestamps stored/served as UTC ISO-8601 with `Z` (`new Date(ms).toISOString()`).
- `publishedAt`: publisher-reported time (RFC822/ISO parsed via `Date.parse`); null if missing/invalid or outside 1990–now+2d sanity window. Missing published time caps freshness at 50 (confidence 0.3) and uses `fetchedAt` as fallback; missing both → freshness 25.
- `fetchedAt`: server ingestion time (UTC). `updatedAt`: source update time if present. Score `computedAt` / ranking `generatedAt` UTC. Human display localised by browser `toLocaleString`.
- Tests cover timezone offsets (GMT dates), invalid dates, future clamp.

## Source registry as code (PRJ-6069)

- `data/source-registry.seed.json` is the code-reviewed registry; onboarding checklist in `docs/legal/SOURCE_AUDIT.md`; `validateRegistry` fails CI/tests for missing ToS/robots/licence/excerpt cap; `wrangler.toml` secrets hold only API keys, never source URLs/keys in code.
- Adding a source = PR updating seed + fixture + contract test + audit table; no hidden scrapers.

## ADR process

- Decisions recorded in `docs/adr/NNNN-slug.md` and indexed in `0000-decision-log.md`; supersede, never delete. Humza-only decisions tracked in `docs/product/OPEN_DECISIONS.md`.
