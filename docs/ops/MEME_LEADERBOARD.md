# Memeability leaderboard (PRJ-5969)

- **Version:** `memeability-leaderboard-v1` (`packages/shared/src/memeLeaderboard.ts`).
- **API:** public `GET /api/v1/leaderboards/memeability?window=1h|24h|week&format=&limit=&minMeme=&includeRisky=` (cached max-age 30s/swr 60s, ETag/304).
- **Purpose:** discovery surface for meme hunters: today's most memeable clusters, not buried in the river.

## Windows, ranking and indicators

- Windows: `1h` (1 hour), `24h` (default), `week` (7 days); cluster is eligible when active (`not takedown/quarantined/archived`) and `lastSeenAt >= now - window`. Unknown window values fall back to `24h`.
- Base score: `cluster.scores.memeability` (0..100).
- **Spectrum-spread bonus indicator:** `spreadBonus = clamp(round(bias.spread/10), 0..10)`, `spreadBonusIndicator` `low` (<3), `medium` (3–6), `high` (≥7); `leaderboardScore = memeability + spreadBonus`.
- Sort: `leaderboardScore` desc, then memeability, sourceCount, clusterId asc; deterministic.
- Default excludes high-risk clusters (`risk >= 60`); `includeRisky=true` (or `excludeHighRisk=false`) includes them for internal/risk-aware views. Quarantined sources are excluded from candidate stories/clusters.
- Format filter: resolved via `resolveFormatId` against `MEME_FORMATS`; unknown format -> 400 `UNKNOWN_FORMAT`. Candidate kept if format is in its top-3 `suggestedFormatsForStory` (`suggestedFormats[]`, `topFormat` returned per item).
- Each item links to its cluster (`clusterUrl: /api/v1/clusters/:id/bundle`) and story (`storyUrl: /api/v1/stories/:id`), with headline, ids, source/member counts, topics, memeability/virality/freshness/risk, biasSpread, spreadBonus/indicator, leaderboardScore, top formats and summary.
- **Empty state:** `emptyState { empty: true, code: "EMPTY_WINDOW", message, suggestion }` when a window/filter has no candidates (e.g. sparse ingestion); message mentions the active format filter/window.

## Limits / gaps

- No web UI panel yet (API/response contract only); no persisted leaderboard history.
- Spectrum-spread bonus is a transparent deterministic heuristic, not a claim of balanced coverage; biasSpread comes from cluster bias scores.
- Risk default threshold 60 may hide controversial-but-newsworthy clusters from meme discovery by design (`includeRisky=true` for review).
- **Tests:** `apps/api/test/meme-leaderboard-artifacts.test.ts` covers windows recomputation, spread bonus/indicators, risk exclusion, format filter/unknown format, limit/minMeme validation, empty state, links, ETag and docs/changelog.
