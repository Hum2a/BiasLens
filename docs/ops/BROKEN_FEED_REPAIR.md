# Broken feed repair workflow and replacement discovery (PRJ-5602)

- **Code:** `FEED_REPAIR_CHECKLIST`, `suggestReplacementFeeds` (`packages/shared/src/feedRepair.ts`, `feed-repair-v1`)
- **Scope:** feeds that are stale, degraded or returning repeated errors in `GET /api/v1/sources/health` / `/api/v1/health/pipeline`.

## Workflow

1. **Detect:** source health shows `stale` (>2x cadence, min 1h), `degraded` (consecutive failures) or error class (`HTTP_ERROR`, `ROBOTS_DISALLOWED`, `CIRCUIT_OPEN`, `RATE_LIMITED`, `PARSE_ERROR`).
2. **Contain:** pause/disable the feed in registry or quarantine the source (`POST /api/v1/admin/sources/:id/quarantine` for poisoning/major outage); keep fetch attempts/audit trail; do not bypass robots/paywalls/ToS.
3. **Repair:** check redirects, canonical URL, feed kind, robots.txt (`robotsStatus`), licence expiry (`licenceExpiresAt`), ToS record, rate limits/429 Retry-After; update the endpoint only after recorded-fixture/contract test passes (`packages/ingestion/test/ingestion.test.ts`, `feeds-contract.test.ts`). Set `robotsStatus: "checked"`, `tosCheckedAt`, `licenceCheckedAt` and note gaps in `docs/legal/SOURCE_AUDIT.md`.
4. **Replacement discovery:** call `suggestReplacementFeeds(brokenFeed, registry)` to rank eligible feeds in the same region/language/vertical with valid licence/rights and checked ToS/robots; same-source fallback only with `includeSameSource: true`. Review top candidates, verify live smoke (`npm run smoke:live`) and add to `SOURCE_AUDIT.md` before enabling.
5. **Verify:** monitored smoke/health shows success on 3 consecutive cycles; stored items remain metadata/excerpt-only; review-retention flags for expired/licence-stopped feeds follow `RETENTION_POLICY.md`.
6. **Record:** update incident/runbook log, source audit row and remediation ticket; attach before/after health + fixture test evidence.

**Checklist constant:** `FEED_REPAIR_CHECKLIST` mirrors the above steps for UI/ops tooling.

**Tests:** `apps/api/test/feed-repair-llm-fallback.test.ts` verifies replacement ranking prefers compatible eligible feeds, excludes broken/same-source/paywalled/unknown/expired/robots-pending candidates, and that the workflow checklist/docs are present.
