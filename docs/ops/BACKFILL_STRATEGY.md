# Historical backfill strategy and per-licence import limits (PRJ-5605)

- **Version:** `backfill-policy-v1` (`packages/shared/src/backfill.ts`; exported `BACKFILL_LICENCE_RULES`, `resolveBackfillPolicy`, `planFeedBackfill`, `planRegistryBackfill`); admin endpoint `GET /api/v1/admin/backfill/plan`; script `npm run backfill:plan`.
- **Purpose:** define safe, licence-driven limits for historical/metadata backfill before any execution, with a dry-run registry plan and audit-friendly policy.

## Per-licence rules

| Licence status | Historical import | Max lookback | Max items/feed | Max items/run | Written licence required | Notes |
| --- | --- | ---: | ---: | ---: | --- | --- |
| `open_feed` | allowed | 90 days | 500 | 1,000 | no | public metadata/excerpt feeds, robots/ToS respected |
| `api_free` | allowed | 30 days | 300 | 600 | no | free API tier, attribution/rate limits, no paid tier |
| `api_key_free_tier` | allowed | 30 days | 300 | 600 | no | free quota only; never paid credits |
| `licensed` | allowed | 365 days | 2,000 | 5,000 | yes (`licenceCheckedAt` + `licenceExpiresAt`, non-expired) | capped to contract period; no paywall bypass unless contract explicitly allows metadata |
| `terms_forbid` | **denied** | 0 | 0 | 0 | — | the publisher's terms rule out this use |
| `metadata_only` | **denied** | 0 | 0 | 0 | — | current metadata polling only; excerpts null |
| `licensed_wire` | **denied** | 0 | 0 | 0 | yes (if future contract permits) | wire content disabled for historical import by default |
| `unknown` | **denied** | 0 | 0 | 0 | yes | legal review required first |

Additional denials: `backfill_disabled` (`BACKFILL_ENABLED=false`), `feed_disabled`, `written_licence_check_missing` / `written_licence_expiry_missing`, `licence_expired`, `paywall_no_historical_backfill` (paywall non-licensed), `robots_not_approved:<status>` (robots must be `checked` or `api`). Out-of-range requested windows are clamped to the licence lookback with reason `lookback_clamped_to_licence_limit`.

## Policy and env limits

`resolveBackfillPolicy(env)` returns `{version, enabled, globalMaxLookbackDays, globalMaxItemsPerRun, rules}`. Env overrides only tighten/configure:
- `BACKFILL_ENABLED=false` disables all backfill plans;
- `BACKFILL_MAX_LOOKBACK_DAYS` caps every licence's lookback (0..3650);
- `BACKFILL_MAX_ITEMS_PER_RUN` caps total run budget (default 2000, max 50000).

`planFeedBackfill({feed, now, from, to, requestedItems, env})` returns allowed/reasons, max lookback, requested/effective window (UTC ISO), effective window days, max items, metadataOnly flag, written-licence flag and notes. `planRegistryBackfill({registry, now, from, to, sourceId, requestedItems, includeDisabled, env})` returns totals including per-feed planned items and `plannedItemsWithinRunCap` (`min(sum per-feed, globalMaxItemsPerRun)`), clamped count and notes.

## Admin API and report

- `GET /api/v1/admin/backfill/plan?from=&to=&sourceId=&requestedItems=&includeDisabled=1` (admin scope; anonymous 401, non-admin 403): dry-run plan, validates date/requestedItems (400), unknown sourceId 404. No fetching or writes; `endpoint` echoed.
- `npm run backfill:plan` writes `docs/ops/BACKFILL_PLAN_REPORT.md` offline from the seed registry (currently 26/26 seed feeds allowed because all enabled seed feeds have open/free licences; 12,600 max per-feed items, capped to 2,000 under default global run cap; 0 denied).
- Execution strategy (future PR / manual): apply plan per feed; allocate the global run cap across feeds; advance a checkpoint per feed/day; dedupe via canonical URL/GUID; use only permitted historical API windows or existing raw R2 archive replay; store metadata/excerpts only within feed excerptLimit; never fetch article bodies/paywall/login/publisher images; record per-run counts in audit/ingestion run; stop on licence expiry/robots disallow. `docs/ops/COST_GUARDRAILS.md` and $0 policy apply.

**Tests:** `apps/api/test/backfill-soak.test.ts` covers per-licence allow/deny, lookback clamping, expiry/paywall/robots/written-licence checks, env overrides/kill switch, plan totals/global cap, admin endpoint auth/validation, report script/docs/changelog.
