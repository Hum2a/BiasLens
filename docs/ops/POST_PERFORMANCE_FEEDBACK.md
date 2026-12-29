# Post-performance feedback ingestion (PRJ-5899)

- **Version:** `post-performance-v1` (`packages/shared/src/postPerformance.ts`).
- **Exposure:** admin `POST /api/v1/admin/post-performance/import` accepts `{rows:[...]}` or `{csv:"..."}` and returns normalised/joined records + summary (stateless preview; persistent ledger adapter is deployment follow-up).

## Metrics model

Inputs (manual/API/CSV) keyed by meme fingerprint or handoff/post id: `postId`, optional `fingerprint`, `handoffId`, `storyId`, `clusterId`, `agent`, `angleId`, `formatId`, `platform`, `postedAt`, `measuredAt`, `likes`, `comments`, `shares`, `saves`, optional `accountBaseline` and `source`. `normalisePostMetrics` validates required IDs/non-negative metrics/date order and computes:
- **Joins:** every record carries `joins {storyId, clusterId, handoffId, agent, angleId, formatId}` and `postKey` (`fp:<fingerprint>` or `post:<platform>:<postId>`).
- **Normalisation:** weighted engagement = `likes + 2×comments + 3×shares + 2×saves`; engagement per hour over post age (min 10 min); baseline engagement per day from supplied account baseline or defaults (`DEFAULT_ACCOUNT_BASELINE`); `relativePerformance = engagementPerHour / baselinePerHour`; `normalisedScore = 0..100` from relative performance capped 0..2 × 50.
- **Stale metrics:** flagged `stale:true` with `staleReason` when `now - measuredAt > staleAfterHours` (default 72h); future/old measuredAt before postedAt rejected.
- **Provenance:** version, rule, day bucket, ingested timestamp; idempotency key `perf:<postKey>:<measuredAt ISO>` and deterministic `recordId`.

## Import idempotency & CSV

`ingestPostPerformance(existing, rows, {now})` dedupes by idempotency key across existing and within-batch rows, returning `added`, `duplicates`, `invalid` with indices/errors (invalid rows never abort valid ingestion). `parsePostPerformanceCsv(csv)` reads header columns (required `postId,postedAt,likes,comments,shares,saves`) into rows with line-level errors. Repeated CSV/API uploads of the same post/measurement are no-ops.

`buildPostPerformanceSummary(records)` aggregates count, average `normalisedScore`, stale count and latest measurement by story/angle/format plus totals/platforms.

## Limitations

- Endpoint is a stateless preview; D1/KV ledger persistence + auth for external Projects/Instagram exporters is follow-up.
- Normalisation is heuristic (weighted engagement vs baseline/day) and should be calibrated against real account data; stale/CSV fixtures are synthetic.
