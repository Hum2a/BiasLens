# Operational alerts: freshness, ranking and moderation (PRJ-6212)

- **Version:** `observability-alerts-v1` (`packages/shared/src/observabilityAlerts.ts`, admin `GET /api/v1/admin/alerts`, drill `npm run alerts:drill`).
- **Policy (`resolveAlertPolicy`):** `ONCALL_ALERT_MINUTES` default **10** (1-60); `ALERT_STALE_FEED_MINUTES` default 780 (updates are up to 10 hours apart); `ALERT_RANKING_P95_MS` default 500; target `on_call`; stale banner threshold 30 min.

## Rules

| Alert type | Trigger | Severity | Stale banner | Action |
| --- | --- | --- | --- | --- |
| `feed_outage` | feed health status `down`, `auto_disabled` or `licence_expired` | critical | yes | Page on-call within 10 min, serve cached/stale feed, repair via `BROKEN_FEED_REPAIR.md`/DLQ replay |
| `freshness_stale` | status `stale` or last success > `ALERT_STALE_FEED_MINUTES` | warning | yes | Show stale-data banner; check scheduler/fetcher/cadence |
| `ranking_latency` | ranking p95 > `ALERT_RANKING_P95_MS` | warning (critical if >2x) | no | Switch to degradation policy (reduced feed/cached), inspect load drill |
| `moderation_overdue` | overdue review items >0 | warning | no | Escalate review queue, legal/defamation path if high-risk |

Every alert carries `createdAt`, `notifyBy` (now + on-call minutes), `target: "on_call"`, `dedupeKey` and delivery channels. A simulated feed outage raises critical `feed_outage` alert(s) with `notifyBy` within 10 minutes and `staleBannerActive: true`.

## APIs & drill

- `GET /api/v1/admin/alerts` (admin scope) computes live alerts from `sourceHealth()` plus optional `rankingP95Ms`/`moderationOverdueCount` query parameters for drills.
- `npm run alerts:drill` simulates a feed outage (stale/down feed states), verifies on-call receive window <=10 min and stale banner active, writes `docs/ops/ALERT_DRILL_REPORT.md`, exits non-zero on failure.
- Existing stale data banner in feed responses comes from `degradation-v1` (`staleMinutes` over threshold) and source health `stale` status; alerts link operators to that banner. On-call rota naming is tracked separately (PRJ-6218, Humza-only).

**Tests:** `apps/api/test/observability-alerts-fraud-controls.test.ts` checks policy, feed outage/stale/ranking/moderation alert generation, notifyBy <=10m, stale banner flag, admin endpoint auth/exposure and drill CLI/report.
