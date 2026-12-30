# Canonical data model & ERD

- **Tickets:** PRJ-5433, PRJ-6051, PRJ-6052, PRJ-6053, PRJ-6054, PRJ-6055, PRJ-6062, PRJ-6067
- **Schema files:** `schemas/story.schema.json`, `schemas/story-cluster.schema.json`, `schemas/meme-handoff.schema.json`; runtime Zod in `packages/shared`.

## Entities

```
publishers (sourceId PK)
  └── feeds (feedId PK, sourceId FK)        # endpoint separate from publisher identity
  └── outlet_bias_seeds (sourceId FK)       # legacy prior, low confidence
sources? (publisher + feed merged in registry JSON; D1 normalised: publishers, feeds)

articles (articleId PK, feedId FK, sourceId FK)
  ├── canonicalUrl UNIQUE, contentHash, simhash, duplicateOf FK
  ├── title, excerpt, author, publishedAt, fetchedAt, language, ...
  └── rights flags (excerptLimit, imageRights, licenceStatus)

story_clusters (clusterId PK)
  ├── representativeArticleId FK, representativeHeadline, firstSeenAt, lastSeenAt
  ├── topics[], entities[], sourceIds[], articleCount, biasSpread, lifecycle
  └── scores: JSON (latest) + score_versions table rows (versioned)

scores (id PK, targetType article|cluster, targetId, rubricVersion, computedAt, inputsHash, ...)
  # immutable versioned analyses; unique(targetType,targetId,rubricVersion,inputsHash)

claims (claimId PK, storyId FK, agentId, intent, status, expiresAt, idempotencyKey, createdAt)
feedback (id PK, storyId, claimId, agentId, reasonCode, outcome, postedUrl, idempotencyKey)
api_keys (keyId PK, keyPrefix UNIQUE, keyHash, agentId, scopes[], expiresAt, revokedAt)
audit_events (id PK, ts, actor, action, targetType, targetId, meta JSON)
ingestion_runs (runId PK, startedAt, finishedAt, stats JSON)
fetch_attempts (id PK, feedId, ts, status, httpStatus, latencyMs, errorClass, items)
moderation_events (id PK, ts, targetType, targetId, action, reason)
```

## Canonical story record (`Story`)

| Field | Type | Rules |
| --- | --- | --- |
| `id` | string | Stable ID: `st_` + base62 of sha256(canonicalUrl or sourceId+guid). Deterministic for idempotency |
| `sourceId` | string | Publisher canonical ID (e.g. `bbc-news`) |
| `feedId` | string | Feed endpoint ID (e.g. `bbc-news-world-rss`) |
| `title` | string | 1–500 chars, HTML stripped, sanitised, NFC normalised |
| `excerpt` | string \| null | Plain text, ≤ `min(source.maxExcerptChars, 280)`; never full body |
| `url` | string (uri) | Original link from feed/API (https) |
| `canonicalUrl` | string (uri) | Normalised absolute URL |
| `guid` | string \| null | Source-provided ID/guid |
| `author` | string \| null | If present |
| `publishedAt` | ISO-8601 UTC \| null | Parsed from feed/API; null if unknown (flagged) |
| `fetchedAt` | ISO-8601 UTC | Server time at ingestion |
| `updatedAt` | ISO-8601 UTC \| null | Source update time |
| `language` | string | BCP-47 (e.g. `en`) |
| `topics` | string[] | Controlled topic taxonomy (e.g. `politics`, `tech`, `sport`, `weird`) |
| `entities` | `{name,type}[]` | Optional extracted entities |
| `rights` | object | `{licenceStatus, excerptLimit, imageRights, attributionText, paywall}` |
| `contentHash` | string | sha256 hex of normalised title+excerpt+date |
| `simhash` | string (hex16) | 64-bit simhash of title+excerpt tokens |
| `clusterId` | string \| null | Assigned cluster |
| `duplicateOf` | string \| null | Canonical article ID if duplicate |
| `lifecycle` | enum | `ingested`, `active`, `archived`, `takedown`, `quarantined` |
| `scores` | object \| null | Latest score object (see below); full versions in `scores` |
| `explanation` | string[] | Human-readable provenance/score notes |

## Score object (`StoryScores`)

```json
{
  "rubricVersion": "scores-v1",
  "computedAt": "2026-12-28T12:00:00Z",
  "inputsHash": "sha256:…",
  "bias": { "score": -28, "confidence": 0.62, "label": "Lean estimate", "signals": [ { "type": "loaded_term", "term": "slash benefits", "direction": -1, "weight": 0.4, "evidence": "headline" } ] },
  "virality": { "score": 54, "confidence": 0.55, "signals": [] },
  "memeability": { "score": 71, "confidence": 0.5, "signals": [] },
  "freshness": { "score": 88, "confidence": 0.9, "signals": [ { "type": "age_hours", "value": 1.5, "halfLife": 12 } ] },
  "risk": { "score": 18, "confidence": 0.7, "flags": [] },
  "sensationalism": { "score": 42, "confidence": 0.6, "signals": [] }
}
```

All scored 0–100 except `bias.score` signed −100..+100. Scores are clamped and rounded integers; confidence 0–1 two decimals.

## Cluster record (`StoryCluster`)

| Field | Type | Rules |
| --- | --- | --- |
| `id` | string | `cl_` + base62 hash of earliest canonical article ID |
| `representativeHeadline` | string | Verbatim headline from representative article |
| `representativeArticleId` | string | Article with highest trust/completeness; tie earliest |
| `articleIds` | string[] | Active members |
| `sourceIds` | string[] | Unique publishers |
| `firstSeenAt`/`lastSeenAt` | ISO UTC | Min/max published/first seen |
| `topics` | string[] | Union of member topics |
| `bias` | object | `{median, min, max, spread, bySource: {sourceId: score}}` |
| `scores` | object | Cluster composite lens scores (max/median of members as defined in ranking) |
| `lifecycle` | enum | `breaking`, `developing`, `settled`, `archived`, `takedown`, `quarantined` |
| `confidence` | number | Cluster cohesion 0–1 |
| `summary` | string | Extractive, citation-grounded one/two sentences |

## Dedupe keys (PRJ-6062)

- **Canonical URL:** lowercase scheme/host, drop `www.`, drop default port, drop fragment, strip `utm_*`, `fbclid`, `gclid`, `mc_cid`, `mc_eid`, `igshid`, `ref` only when safe; collapse duplicate slashes; remove trailing slash except root. AMP/print variants (`/amp`, `/print`, `?output=1`) stripped when they point to same path.
- **Content hash:** `sha256(normalizeText(title) + "\n" + normalizeText(excerpt) + "\n" + dateOnly(publishedAt))`.
- **SimHash:** 64-bit over 3-gram word shingles of `title + " " + excerpt`; Hamming ≤ 7 + Jaccard ≥ 0.55 + within 72 h → near duplicate.

## D1 schema

SQL migrations in `migrations/` (authoritative; generated from `packages/shared` Zod types). Tables: `publishers`, `feeds`, `articles`, `story_clusters`, `cluster_articles`, `scores`, `claims`, `feedback`, `api_keys`, `audit_events`, `ingestion_runs`, `fetch_attempts`, `moderation_events`, `idempotency_keys`. Search scores stories in the Worker; the unused FTS5 table was dropped in `0042`. See `migrations/0001_init.sql`.
