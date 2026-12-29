# Claim fairness, breaking bursts, cluster quality and dedupe maintenance (PRJ-5877, PRJ-5637, PRJ-5640, PRJ-5626)

- **Versions:** `claim-fairness-v1` (`packages/shared/src/claimFairness.ts`), `burst-detection-v1` (`BURST_DETECTION_VERSION` in `packages/core/src/burstDetection.ts`), `cluster-quality-v1` (`packages/core/src/clusterQuality.ts`), `dedupe-backfill-v1`/`dedupe-metrics-v1` (`packages/core/src/dedupeMaintenance.ts`).
- **Exposure:** `GET /api/v1/claims/fairness` (policy), `GET /api/v1/bursts` (live burst assessment), `npm run eval:clusters` → `docs/ops/CLUSTER_QUALITY_REPORT.md`; offline/deterministic, $0.

## Claim fairness / anti-starvation (PRJ-5877)

`resolveClaimFairnessPolicy(env)` returns `{enabled, windowHours, tolerance, penaltyWeight, roundRobin}`; **disabled by default** (`CLAIM_FAIRNESS_ENABLED=true` toggles on), env overrides clamped (`CLAIM_FAIRNESS_WINDOW_HOURS`, `CLAIM_FAIRNESS_TOLERANCE`, `CLAIM_FAIRNESS_PENALTY_WEIGHT`, `CLAIM_FAIRNESS_ROUND_ROBIN`). `assessClaimFairness({agent, candidates, history, now})` counts recent picks per agent in window, computes desired share, over-representation delta and `scoreAdjustment` (0 when disabled; negative penalty proportional to over-share × weight when enabled), plus `nextPreferredAgent` round-robin hint for under-represented agents. `simulateClaimFairnessDay` simulates a day of picks across N agents (5-min spacing): enabled fairness round-robins so 3-agent top picks are spread evenly within `tolerance` (`withinTolerance:true`); disabled mode reproduces fastest-agent starvation (first agent takes all picks). Deterministic/pure; toggling disabled leaves ranking unchanged.

## Breaking-news burst detection (PRJ-5637)

`evaluateBreakingBursts({clusters, now, env})` filters valid articles within `windowMinutes` (default 30), counts distinct sources and velocity vs topic baseline (`topicBaselinePerHour` or `baselineArticlesPerHour` default 2). Promotion to `lifecycle:"breaking"` requires **≥3 independent sources** (`minIndependentSources`), velocity ≥ `baselineMultiplier` (2×) and `burstScore` ≥ 50 (`0.55×sourcesScore + 0.45×velocityScore`). Single-source spam (many articles, 1 source) never promotes (`reasons:["single_source_spam_blocked"]`); below-threshold cases explain why. Promoted assessments include `burstScore`, `sourceIds`, `firstSeenAt`, `promotedAt`, `expiresAt = promotedAt + decayMinutes` (120), confidence/provenance. Re-evaluation after decay expires promotion (`lifecycle:"decayed"`, `promoted:false`, reason `burst_promotion_decayed`); optional `excludeArticleIds` filters retracted/removed articles. Idempotent pure reruns; API `GET /api/v1/bursts` computes from current clusters.

## Cluster quality evaluation with gold story set (PRJ-5640)

`fixtures/evals/cluster-gold.json` holds labelled items with gold/predicted clusters across topics (`weird`, `politics`, `sport`, `business`) and languages (`en`, `fr`). `evaluateClusterQuality` computes pairwise precision/recall/F1 (via `pairwiseF1`) and BCubed precision/recall/F1 (`computeBcubed`), slices per topic and per language, gates thresholds (`pairwiseF1 ≥0.8`, `bcubedF1 ≥0.8`) and baseline regression (`maxRegression 0.02`). Failures mark `gate.blocked:true`; `npm run eval:clusters` writes `docs/ops/CLUSTER_QUALITY_REPORT.md`, exits 1 on failure; `--simulate-regression` degrades predicted clusters and fails with threshold/regression failures; `--update-baseline` deliberately refreshes `fixtures/evals/cluster-gold-baseline.json`. Report cites `datasetVersion`.

## Dedupe backfill, metrics dashboard & labelled-pair maintenance (PRJ-5626)

`runDedupeBackfillBatch` processes resumable batches (default 50) from a checkpoint `{nextOffset, processed, errors, batches, duplicatePairs, errorIds}`; invalid records increment error count without aborting; detects duplicate pairs via canonical URL or normalised title; returns `done`, `progress {processed,total,offset,nextOffset,percent,errors}` and `duplicatesFound`; continuing batches until `done` completes with progress/error counts. `buildDedupeMetricsDashboard` reports duplicate rate/articles/pairs per source plus labelled-pair confusion counts and precision/recall/F1 for the current threshold; `selectBorderlinePairs` samples unlabelled pairs nearest threshold; `maintainLabelledPairs` merges new labels deduping by unordered pair key (updates changed labels, ignores identical duplicates).

## Limitations

- Fairness is a deterministic heuristic and only exposed as policy/simulation here; live pick integration is gated behind the config toggle.
- Burst evaluation uses cluster/article metadata; live shadow tuning and CDN/API publication hooks are deployment follow-ups.
- Gold/dedupe fixtures are synthetic; larger human-labelled sets and live shadow samples remain external.
- Dedupe maintenance modules are pure helpers; wiring the backfill worker/checkpoint persistence to D1 is follow-up ops work.
