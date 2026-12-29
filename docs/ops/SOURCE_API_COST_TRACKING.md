# Per-source/API cost tracking and free-tier budget alerts (PRJ-5610)

- **Version:** `source-cost-v1` (`packages/shared/src/sourceCost.ts`); admin endpoint `GET /api/v1/admin/cost/sources` (admin scope only; 401 anonymous, 403 non-admin).
- **Policy:** **$0 paid spend**. Every source/API policy sets `paidSpendAllowed: false` and `budgetUsd: 0`; free-tier quotas and call estimates are tracked per source.

## Free-tier API policies

| API key | Kind | Monthly free quota (calls) | Est. calls/fetch | $/1k calls | Notes |
| --- | --- | ---: | ---: | ---: | --- |
| `guardian-content-api` | `guardian` | 150,000 | 1 | 0 | Guardian Open Platform free non-commercial tier; no paid upgrade without approval |
| `gdelt-doc-2` | `gdelt` | 75,000 | 1 | 0 | GDELT DOC 2.0 free API; fair-use throttling |
| `public-rss` | `rss` | unlimited free | 1 | 0 | public publisher feeds; respect robots/ToS/cadence |
| `public-atom` | `atom` | unlimited free | 1 | 0 | public publisher feeds |
| `public-jsonfeed` | `json` | unlimited free | 1 | 0 | public JSON Feed |
| `public-sitemap` | `sitemap` | unlimited free | 1 | 0 | public news sitemap |

`SOURCE_MONTHLY_QUOTA_<API>` (e.g. `SOURCE_MONTHLY_QUOTA_GUARDIAN_CONTENT_API=100000`) overrides/lowers a quota for budget tests; it never enables paid spend.

## Evaluation

`evaluateSourceApiCosts({ registry, now?, callsBySource?, env? })`:

- Estimates calls this month per source from enabled feed cadence: `ceil(1440 / cadenceMinutes) * dayOfMonth`. Disabled feeds add 0 calls.
- Optional `callsBySource` (or admin query `?calls=<url-encoded JSON object sourceIdâ†’monthly calls>`) overrides estimates with observed/dashboard calls.
- Rows include `sourceId`, `api`, `feeds`, `enabledFeeds`, `licenceStatuses`, `estimatedCallsThisMonth`, `monthlyQuotaCalls`, `quotaRatio`, `projectedMonthlyCostUsd` (always $0 under free policies), `freeTier`, `paidSpendAllowed: false`, `status` (`ok`/`warning`/`critical`/`unlimited_free`).
- Alerts: `budget_warning_80` at â‰¥80% of quota (warning), `budget_critical_95` at â‰¥95% (critical). Actions say reduce cadence/pause feed and do not upgrade to paid without Humza approval; `paidSpendAllowed` stays false.
- Summary aggregates source/API counts, estimated calls, projected cost, warnings and criticals. `note` states provider dashboards remain source of truth.

## Endpoint, report and docs

- `GET /api/v1/admin/cost/sources` returns the report + `endpoint` + `policyDoc`; invalid `calls` JSON returns 400 `VALIDATION_ERROR`.
- `npm run sources:report -- --write` writes `docs/ops/SOURCE_API_COST_TRACKING.md` from the seed registry offline (no network, no paid calls).
- Registry legality/ownership/cadence/robots/ToS fields live in `data/source-registry.seed.json`; cost guardrails live in `docs/ops/COST_GUARDRAILS.md` and usage headroom in `docs/ops/USAGE_HEADROOM.md`.
- **Known gaps:** provider dashboards are not polled automatically (no paid monitoring API); estimates assume steady cadence and should be reconciled via `?calls=`. Paid quotas/tiers remain blocked pending Humza approval.
- **Tests:** `apps/api/test/source-coverage-cost.test.ts` covers policies/estimates/overrides/thresholds/$0 guardrail, admin auth, invalid `calls` JSON, report script/docs.

