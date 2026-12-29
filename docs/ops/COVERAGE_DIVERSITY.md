# Coverage diversity metrics dashboard (PRJ-6193)

- **Version:** `coverage-diversity-v1` (`packages/shared/src/coverageDiversity.ts`, public `GET /api/v1/diversity`, admin `POST /api/v1/admin/diversity/review`).
- **Purpose:** detect silent source-mix drift (feed failures, news cycles, ranking changes) in exposure by outlet, topic, geography and viewpoint, and log the weekly diversity review.

## Metrics

For the current window (default 7 days, `DIVERSITY_WINDOW_DAYS`) vs the immediately preceding baseline window (default 7 days, `DIVERSITY_BASELINE_DAYS`), over active stories (`lifecycle` not quarantined/takedown):

| Exposure | Source from story |
| --- | --- |
| `exposure.byOutlet[] {key, count, share}` | `story.sourceId` (plus an ownership-aware concentration alert via top outlet share) |
| `exposure.byTopic[]` | primary `story.topics[0]` (or `untagged`) |
| `exposure.byGeography[]` | `story.geo.storyCountry` → `publisherCountry` → `unknown` |
| `exposure.byViewpoint[]` | `scores.bias.score` band: `left` ≤ −20, `centre` −20..20, `right` ≥ 20, `unknown` |

`summary` exposes top outlet/geography/viewpoint/topic; `drifts[]` lists any outlet/topic/geography/viewpoint share changes ≥ `DIVERSITY_DRIFT_DELTA_WARN` (default 0.25) vs baseline.

## Alerts

| Code | Trigger |
| --- | --- |
| `feed_loss` | Enabled feed state shows `error`/`robots_disallowed` with ≥2 consecutive failures or a more recent error than success (critical at ≥3 failures); **or** `?simulateFeedLoss=<sourceId>` (simulated feed-loss removes that source's stories and emits a `feed_loss` alert). |
| `outlet_concentration` | Top outlet share > `DIVERSITY_TOP_OUTLET_SHARE_WARN` (default 0.45) with ≥ min sample. |
| `geography_concentration` | Top geography share > `DIVERSITY_GEOGRAPHY_SHARE_WARN` (default 0.70). |
| `viewpoint_imbalance` | Top viewpoint band share > `DIVERSITY_VIEWPOINT_SHARE_WARN` (default 0.75). |
| `exposure_drift` | Any dimension share changed ≥ drift threshold vs baseline window. |
| `low_sample` | Window has fewer than `DIVERSITY_MIN_SAMPLE` (default 5) stories — shares/uncertainty caveat. |

## Weekly review logging

- `GET /api/v1/diversity` returns `weeklyReview { cadence: "weekly", lastReviewedAt, nextDueAt, overdue, lastReview }`.
- `POST /api/v1/admin/diversity/review { notes? }` (admin scope) recomputes the report and writes append-only audit event `diversity.review_logged` with notes, alert codes, window size, top outlet/viewpoint and `nextReviewDueAt` (+7 days). `weeklyReview.overdue` turns false once a review is logged; `GET /api/v1/diversity?simulateFeedLoss=bbc-news` is the drill path for "alert fires in simulated feed-loss".
- **Tests:** `apps/api/test/fairness-diversity-ratings-moderation-appeals.test.ts` covers exposure shares/drifts, simulated feed-loss alert, real feed-failure alert, low-sample alert, API dashboard, admin-only weekly review logging + overdue flag clearing, and docs.
