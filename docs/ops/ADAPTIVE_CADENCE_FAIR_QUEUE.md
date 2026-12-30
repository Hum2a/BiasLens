# Adaptive polling cadence and fair global fetcher queue (PRJ-5507, PRJ-5509)

- **Versions:** `adaptive-cadence-v1` (`packages/ingestion/src/adaptiveCadence.ts`), `fair-fetch-queue-v2` (`packages/ingestion/src/fetchQueue.ts`). Since v2 a feed's priority rises one level for each day it waits, so none is left unread (PRJ-6143).
- **Scope:** scheduler (`selectDueFeeds`), ingestion runner (`runIngestion`), feed state (`itemsPerHour`, migration `0030_feed_velocity_cadence`) and source health (`GET /api/v1/sources/health`).

## Adaptive cadence (PRJ-5507)

`resolveAdaptiveCadencePolicy(env)` resolves bounded policy defaults/overrides and `resolveAdaptiveCadence(feed, state, policy)` uses estimated source velocity in items/hour:
- explicit `state.itemsPerHour` when present (persisted `feeds.items_per_hour` on successful polls);
- otherwise derived from the latest successful poll: `lastItems * 60 / feed.cadenceMinutes`.

| Band | Rule (default policy) | Effective cadence | Reason |
| --- | --- | --- | --- |
| `high` | velocity ≥ `highItemsPerHour` (60) | `base * fastFactor` (0.5), min 5 min | `high_velocity_faster` |
| `normal` | between low and high | base | `normal_velocity_unchanged` |
| `low` | 0 < velocity ≤ `lowItemsPerHour` (6) | `base * slowFactor` (2), max 240 min | `low_velocity_slower` |
| `idle` | velocity = 0 on a successful poll | `base * idleFactor` (2) | `idle_source_slower` |
| `unknown` | no velocity signal | base (clamped) | `no_velocity_signal` |
| error | `consecutiveFailures > 0` | base (clamped) | `failure_backoff_uses_base_cadence` (scheduler still adds exponential failure backoff) |

Effective cadence is clamped to `[minMinutes, maxMinutes]` (defaults 5..240). Env overrides (all bounded): `FEED_ADAPTIVE_MIN_MINUTES`, `FEED_ADAPTIVE_MAX_MINUTES`, `FEED_ADAPTIVE_HIGH_ITEMS_PER_HOUR`, `FEED_ADAPTIVE_LOW_ITEMS_PER_HOUR`, `FEED_ADAPTIVE_FAST_FACTOR`, `FEED_ADAPTIVE_SLOW_FACTOR`, `FEED_ADAPTIVE_IDLE_FACTOR`. Kill switch: `FEED_ADAPTIVE_CADENCE=false` (falls back to static `feed.cadenceMinutes`). `selectDueFeeds` requires `adaptiveCadence: true` (default false for deterministic legacy behavior); `runIngestion` enables it unless the kill switch is set and passes env-resolved policy.

Each successful `fetchFeed` records `itemsPerHour = items * 60 / cadenceMinutes` (rounded 2dp); MemoryStore/D1Store keep the latest value (`feeds.items_per_hour`, migration `0030_feed_velocity_cadence`). Source health exposes `cadenceMinutes`, `effectiveCadenceMinutes`, `cadenceBand`, `cadenceReason`, `itemsPerHour`, and computes `nextDueAt` using the effective cadence. `DueFeed` carries the same adaptive metadata when enabled.

## Fair global fetcher queue (PRJ-5509)

`orderFairQueue(items, { maxFeeds, maxPerSource })` groups due feeds by `sourceId`; within a source feeds are ordered priority, overdue, id. Each round selects one feed from every eligible source, ordering sources by their next feed's priority, overdue, then sourceId. Repeated rounds fill up to `maxFeeds` (default 50) or until exhausted, so a source with many feeds cannot starve other sources; `maxPerSource` optionally hard-caps selections per source per cycle. Returns `{ items, stats }` where `stats` includes `totalDue`, `selected`, `sources`, `sourcesWithSelected`, `selectedBySource`, `skippedByMaxFeeds`, `skippedByMaxPerSource`, `rounds`.

`selectDueFeeds(..., { fairAcrossSources: true, maxPerSource? })` applies the fair queue; default false preserves task order for existing callers. `runIngestion` enables it unless `FEED_FAIR_QUEUE=false`; `FEED_MAX_FEEDS_PER_SOURCE` sets an optional per-cycle per-source cap. Never-polled feeds receive max overdue priority so a tight `maxFeeds` cap cannot starve newly enabled sources. Working set stays bounded by `maxFeeds`/`maxPerSource`; cron stays in-process (no paid Queue).

## Known gaps

- Velocity is estimated from item counts per poll, not full 24h rolling windows; a source with one unusually large poll may temporarily speed up until the next poll updates `itemsPerHour`.
- No per-source minimum interval override beyond `minMinutes`; very slow sources cap at `maxMinutes` (default 240).
- Fair queue metrics are returned from `orderFairQueue`/`selectDueFeeds` callers but not yet persisted per ingestion run (run summary records attempted/ok/error counts only).
- **Tests:** `packages/ingestion/test/adaptive-cadence-fair-queue.test.ts` (policy/bands/clamps/env, scheduler cadence fairness/order, queue stats/caps, ingestion integration) and `apps/api/test/adaptive-cadence-fair-queue.test.ts` (source-health exposure, docs/migration/changelog).
