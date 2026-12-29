# Usage metering, headroom dashboard & unit costs (PRJ-6103)

- **Version:** `usage-headroom-v1` (`packages/shared/src/usageHeadroom.ts`, admin `GET /api/v1/admin/usage/headroom`).
- **Purpose:** show free-tier usage/headroom for Workers requests, D1 reads/writes/storage, R2 raw archive storage, Queues and Vectorize, attribute usage to pipeline/agent actions, alert on anomalies and expose unit costs per 1k stories/claims/handoffs/MCP calls.

## Metered services & free-tier limits

| Service | Metric | Default free-tier limit | Metered from |
| --- | --- | --- | --- |
| Workers requests | requests/day | 100,000 | audit `api.call` count for today (+ handoff/MCP calls) |
| D1 rows read | rows read/day | 5,000,000 | estimated from request count + list sizes |
| D1 rows written | rows written/day | 100,000 | stories + clusters + claims + feedback + audit events |
| D1 storage | bytes | 5 GB | JSON byte estimate of current stories/clusters/claims/feedback |
| R2 storage (raw archive) | bytes | 10 GB | sum of stored (compressed) raw archive `bytes` |
| Queues ops | ops/month | 1,000,000 | 0 in v1 (cron-direct; queues unused) |
| Vectorize queries | ops/month | 0 | 0 in v1 (vectors deferred) |

Limits are overridable via env (`USAGE_WORKERS_REQUESTS_DAILY_LIMIT`, `USAGE_D1_ROWS_READ_DAILY_LIMIT`, `USAGE_D1_ROWS_WRITTEN_DAILY_LIMIT`, `USAGE_D1_STORAGE_BYTES_LIMIT`, `USAGE_R2_STORAGE_BYTES_LIMIT`, `USAGE_QUEUE_OPS_MONTHLY_LIMIT`, `USAGE_VECTOR_QUERIES_MONTHLY_LIMIT`; warn/critical ratios `USAGE_WARN_RATIO` default 0.8, `USAGE_CRITICAL_RATIO` default 0.95).

## Dashboard response

`computeUsageHeadroom(snapshot, policy)` returns `version`, `day`, `generatedAt`, `policy`, `services[] { service, label, metric, used, limit, ratio, headroom, status: ok|warning|critical|unused, note }`, `alerts[]`, `unitCosts`, `estimationNote`. The API adds `snapshot`, `source: "store-estimate"` and `providerComparison`.

- **Alerts:** `headroom_warning_80` at ≥80% of any limit; `headroom_critical_95` at ≥95% (or any positive usage where limit is 0, e.g. Vectorize).
- **Anomaly alert:** `detectUsageAnomalies(current, baseline, { multiplier: 2 })` flags metrics that more than doubled vs a baseline snapshot (with meaningful absolute floors), e.g. R2 growth >2x/+1MB, Workers requests >2x/+100; emitted as `usage_anomaly` alerts. Operators can export daily snapshots from the API response and pass them back to the detector function.
- **Unit costs:** `paidSpendUsd` and `costPer1kStoriesUsd`, `costPer1kClaimsUsd`, `costPer1kHandoffsUsd`, `costPer1kMcpCallsUsd` (v1 paid spend is $0, so all unit costs are $0; note explains future paid-provider use).
- **Provider comparison:** values are computed from local D1/R2 metadata and audit counters; compare with the Cloudflare dashboard before quota decisions. No paid resources.

**Acceptance tests:** pure headroom ratios/status/alerts including critical override, unit-cost visibility, anomaly detection (2x growth and spike-from-zero), and admin API auth + response shape with a critical R2/Workers alert triggered by env limit override. Docs linked from `COST_GUARDRAILS.md`.
