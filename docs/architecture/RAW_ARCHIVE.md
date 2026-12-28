# Raw payload archive in private R2 (PRJ-6089)

- **Version:** `raw-archive-v1` (`apps/api/src/archive.ts`, `apps/api/src/ingest.ts`, `packages/ingestion/src/adapters.ts`).
- **Goal:** keep raw feed payloads for replay/audit without public exposure and without storing the same bytes twice.

## Storage layout

- **Content-addressed key:** `raw/sha256/<first 2 hex>/<sha256>.<gz|bin>`; the SHA-256 is computed over the exact response bytes (UTF-8 encoded text from the fetcher).
- **Compression:** payloads are gzip-compressed when that makes them smaller (and >64 bytes); otherwise stored as `identity`. Metadata records `encoding`, stored `bytes` and `originalBytes`.
- **Private R2 bucket:** binding `RAW` → `biaslens-raw` (`wrangler.toml`), no public bucket route or custom domain; only the Worker reaches it, and archive API routes require an admin key.
- **D1 metadata:** `raw_archive` (existing table extended in `0018_ownership_archive_cost_incidents.sql`) with `content_hash` PK, `feed_id`, `source_id`, `r2_key`, `fetched_at`, `expires_at`, `bytes`, `original_bytes`, `content_type`, `encoding`; `raw_archive_links(content_hash, article_id)` links payloads to the parsed articles that came from them.
- **Dedupe:** if metadata and the R2 object for a hash already exist, `archiveRawPayload` returns `{ deduped: true, archived: false }` and does not write a second object — identical payloads from different feeds/fetches are stored once.

## Ingest wiring & traceability

1. `fetchFeed` captures `rawBody` + `rawContentType` on successful fetches (never persisted in feed state or logs).
2. `runIngestion` archives each raw payload before running the pipeline and stamps every `FeedItem` from that fetch with `rawHash`.
3. `normalizeArticle` stores `rawHash` on the story; migration 0018 persists `articles.raw_hash`. After upsert, `store.linkRawArchive(rawHash, storyId)` records article↔payload links.
4. Archive errors are logged as `raw_archive_error` (feed id + error name, no payload) and never block ingestion.

## Access, restore/replay and lifecycle

- **Admin-only endpoints** (Bearer key with `admin` scope; 401 anonymous, 403 non-admin):
  - `GET /api/v1/admin/archive` — metadata list with `linkedArticleIds`, stored/original byte totals and retention days.
  - `GET /api/v1/admin/archive/:hash` — metadata + linked article ids.
  - `GET /api/v1/admin/archive/:hash?raw=1` — restores/decompresses the payload and verifies byte length integrity (`archive integrity check failed` on mismatch), returning `body` for replay/parser debugging.
  - `POST /api/v1/admin/archive/purge` — retention sweep deleting expired R2 objects and their metadata/links, with an `archive.purge` audit event.
- **Retention:** default 30 days (`ARCHIVE_RETENTION_DAYS`, 1–365); `expiresAt = fetchedAt + retentionDays`. `purgeExpiredRawArchive` removes R2 objects and D1 rows whose `expiresAt <= now`.
- **Replay check:** tests restore the archived BBC fixture, decompress it and re-parse 8 items, proving restore/replay reads the archive.

## Tests

`apps/api/test/ownership-archive-cost-incidents-vulns.test.ts` covers: same payload stored once (`bucket.puts === 1`), gzip smaller than original, key format and 30-day expiry, identity encoding for tiny bodies, restore byte-for-byte equality + re-parse, ingest wiring (8 stories all carry the raw hash, links match article ids), dossier `rawHash`, admin-only list/raw access (401/403), no public archive route, and the purge endpoint deleting expired objects/metadata/links while keeping fresh ones.
