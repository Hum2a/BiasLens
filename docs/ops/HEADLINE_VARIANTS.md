# Headline-variant grouping for rewritten headlines (PRJ-5620)

- **Version:** `headline-variant-v1` (`packages/shared/src/headlineVariants.ts`; `groupHeadlineVariants`, `normaliseArticleUrl`, `headlineLedgerSimilarity`).
- **Endpoints:** public `GET /api/v1/headline-variants?sourceId=&threshold=0.1..1&maxWindowHours=0..1440&includeSingletons=` (cached 60s/120s SWR); cluster bundle `GET /api/v1/clusters/:id/bundle` + MCP `get_story_bundle` include `headlineVariants`.

## Matching order and rules

1. **Canonical URL** (`normaliseArticleUrl`: https, lowercase host without `www.`, no hash/trailing slash, strips `utm_*`/click IDs, sorts query) — matchedBy `canonical_url`, confidence 1.
2. **Page article ID** metadata (`articleId`) — matchedBy `article_id`, confidence 1.
3. **Body content hash** (`contentHash`) — matchedBy `body_hash`, confidence 1.
4. **Fuzzy headline+lede similarity** — same `sourceId`, within `maxWindowHours` (default 72h), token Jaccard (content tokens title+excerpt) ≥ `threshold` (default 0.62); matchedBy `fuzzy_headline_lede`, confidence = similarity.

Every variant is retained in the group (`variants[]` with `id/storyId/sourceId/title/excerpt/url/canonicalUrl/articleId/contentHash/publishedAt/firstSeenAt/lastSeenAt/biasScore/similarityToPrimary/matchedBy`), plus group `groupId` (`hv_<16hex>` deterministic from source+ids), `primaryId`, `variantCount`, `headlines[]`, `sourceIds[]`, `firstSeenAt`, `lastSeenAt`, `biasDrift {minBias,maxBias,drift}` when ≥2 bias scores, `collapsed` boolean, `confidence`. Report has `totalItems`, `totalGroups`, `collapsedGroups`, `collapsedItems` and notes.

## API

- `GET /api/v1/headline-variants`: groups stored stories (optionally `sourceId`), returns only collapsed groups by default (`includeSingletons=true` includes all); validates threshold/window; deterministic order (sorted by first seen then id). Response adds `filters` and `endpoint`.
- Cluster bundle `headlineVariants`: grouping over cluster member stories (same pure rules); provenance rules include `headline-variant-v1`.

## Negative guarantees

- Two genuinely different articles from one outlet with low headline+lede similarity are **not** merged (fuzzy requires threshold + same source + time window).
- Same headline from different outlets without shared canonical URL/article ID/body hash is **not** merged by fuzzy matching (prevents cross-outlet attribution collapse).
- Variants outside the time window are not fuzzy-merged; URL/article-id/body-hash matches remain authoritative.

## Limits / gaps

- No persisted variant table yet; computed on request from current stories (idempotent/re-runnable).
- Fuzzy matching is token-Jaccard only (no embedding/model call; $0); short headlines with heavy rewrites below threshold may stay separate.
- `biasDrift` is a descriptive score range across retained variants, not a causality claim about rewriting effects.
- **Tests:** `apps/api/test/meme-outcomes-headline-variants.test.ts` covers URL/article-id/body-hash priority, fuzzy positive/negative/window/source negatives, bias drift, deterministic ids, API filters/validation/singletons and cluster bundle exposure.
