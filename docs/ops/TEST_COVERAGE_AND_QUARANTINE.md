# Safety-critical coverage gates & flaky-test quarantine (PRJ-6159)

## Coverage gate

- **Command:** `npm run test:coverage` — runs the API Vitest suite with v8 coverage (`apps/api/vitest.config.ts`) and then `node scripts/check-coverage.mjs apps/api/coverage/coverage-summary.json`.
- **Safety-critical modules (line coverage floor 80%, `coverage-gate-v1`):**

| Module | File |
| --- | --- |
| Ranking | `packages/core/src/ranking.ts` |
| Controversy / brand-safety direction | `packages/core/src/controversy.ts` |
| Check-worthiness | `packages/core/src/checkWorthiness.ts` |
| API service (moderation, claims, agents, review queue) | `apps/api/src/service.ts` |
| Abuse guardrails | `packages/shared/src/abuse.ts` |
| Reputation / anti-gaming | `packages/shared/src/reputation.ts` |
| Weekly digest | `packages/shared/src/weeklyDigest.ts` |
| Incident communications | `packages/shared/src/incidents.ts` |

- The gate fails if the summary file is missing, any required module is absent from the report, or its line coverage is below 80%. Output is available as JSON with `--json`.
- CI runs the coverage gate after `npm test` (`.github/workflows/ci.yml` step "Safety-critical coverage gate (>=80% lines)").

## Flaky-test quarantine

- **Registry:** `scripts/flaky-quarantine.json` (`flaky-quarantine-v1`, `maxDays: 14`, `entries: []`).
- **Entry schema:** `{ "testId": "workspace::file::test name", "workspace": "apps/api", "owner": "agent-or-human", "reason": "why it is flaky", "quarantinedAt": "ISO datetime", "expiresAt": "optional ISO datetime" }`.
- **Rules enforced by `npm run check:quarantine` (`scripts/check-flaky-quarantine.mjs`):**
  - `testId`, `owner` (named owner) and `reason` (≥3 chars) are mandatory; duplicate ids rejected.
  - `quarantinedAt` must be a valid ISO datetime; `maxDays` cannot exceed the 14-day policy.
  - `expiresAt` is optional (defaults to `quarantinedAt + 14 days`); it can never be later than the 14-day limit.
  - Once `now > expiresAt` the entry is **expired** and the gate fails — quarantined tests auto-expire after 14 days unless fixed, re-triaged with a new owner/date, or deleted.
  - Entries expiring within 3 days emit warnings.
- **Weekly report:** `npm run report:quarantine` (or `node scripts/check-flaky-quarantine.mjs --report --json`) prints each quarantined test with owner, expiry and days remaining plus counts (`total`, `expiringSoon`, `expired`); empty registry reports "No quarantined tests." The CI gate and reporting use the same script so reports cannot drift from enforcement.
- **Tests:** the gate script is unit-tested with fixture registries (valid entry passes, expired entry fails exit 1, expiry beyond 14 days fails, warnings at ≤3 days, duplicate/missing owner fails) and CI wiring (`npm run test:coverage`, `npm run check:quarantine`) is asserted.
