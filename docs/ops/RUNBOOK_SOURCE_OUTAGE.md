# Runbook: source feed outage or poisoning (PRJ-6213)

- **Version:** `source-quarantine-v1` (migration `0020_source_quarantine`, admin quarantine API, ingestion skip, feed/rank rebalance, status banner, game-day report `docs/ops/SOURCE_OUTAGE_GAME_DAY_REPORT.md`).
- **Target:** quarantine a bad source in **< 15 minutes** from detection; publish banner and rebalance coverage immediately.

## 1. Detect & open incident (t = 0)

Signals: source health `degraded`/`down` (`GET /api/v1/sources/health`), sudden duplicate/syndicated volume, injected or instruction-like headlines, impossible timestamps, publisher report, or agent feedback flagging wrong facts/unsafe items. Record detection time (`incidentOpenedAt`) and open an incident if readers are affected (`POST /api/v1/admin/incidents` type `outage` or `moderation_error`).

## 2. Quarantine source (< 15 min)

```bash
curl -X POST https://biaslens.humza.website/api/v1/admin/sources/bbc-news/quarantine \
  -H "Authorization: Bearer $ADMIN_KEY" -H "Content-Type: application/json" \
  -d '{"reason":"Injected/duplicate headlines in feed","incidentOpenedAt":"2026-12-28T12:25:00Z"}'
```

- Admin scope required; response includes `quarantine { sourceId, reason, quarantinedAt, ... }`, `elapsedSeconds`, `withinTarget` (<900s), and a `rebalance` preview (`affectedClusters`, `clustersRetainedWithOtherSources`, `clustersHidden`).
- Audited as `source.quarantined` with elapsed seconds and rebalance counts.

## 3. Containment & rebalance (automatic)

- **Ingestion:** `runIngestion` skips feeds whose `sourceId` is actively quarantined (no new items fetched) until released.
- **Feed/rank/search:** stories from quarantined sources are excluded from ranking; clusters with no remaining sources are dropped, mixed clusters remain with their other outlets (rebalance). `GET /api/v1/feed` includes a `sourceBanner { type:"source_quarantine", active:true, message, sources[] }` while any quarantine is active.
- **Status page:** `GET /api/v1/status/incidents` includes `quarantinedSources[]`; `GET /status` shows a "Source temporarily quarantined" banner and the Source registry component is degraded. No source `reason` text is exposed publicly.

## 4. Communicate

- Status page/RSS banner is automatic; add/edit the incident update through the incident approval chain for reader-facing explanation.
- Contact publisher using the `publisherContactTemplate` in `SOURCE_OUTAGE_RUNBOOK` (subject, feed URL, detection time, summary, request for corrected feed). Only use verified publisher contacts from the registry; never include secrets.

## 5. Release & recover

After the publisher fixes the feed or the cause is understood:

```bash
curl -X DELETE https://biaslens.humza.website/api/v1/admin/sources/bbc-news/quarantine \
  -H "Authorization: Bearer $ADMIN_KEY"
```

- Sets `releasedAt`/`releasedBy`, audits `source.quarantine_released`; ingestion resumes on the next cycle, feed/search restore the source and the banner clears.
- Inspect `GET /api/v1/admin/sources/quarantines` for active/historical quarantines.

## 6. Post-incident review (within 3 working days)

Use the `postIncidentReviewTemplate`: detected/quarantined/released timestamps, elapsed vs <900s target, coverage impact (hidden vs rebalanced clusters), what was slow, and follow-up actions with owners/due dates. Link the incident ID and audit request IDs.

## Game-day evidence

`npm run gameday:source-outage -- --write docs/ops/SOURCE_OUTAGE_GAME_DAY_REPORT.md` simulates BBC poisoning, detects 5 minutes before quarantine, verifies quarantine elapsed <900s, feed banner, status banner, BBC hidden from search while Guardian remains visible, rebalance report, publisher/review templates and release restoring BBC. Committed result: `docs/ops/SOURCE_OUTAGE_GAME_DAY_REPORT.md` (**PASS**). Automated tests in `apps/api/test/template-coverage-dr-outage-analytics.test.ts` cover the same checks via API + direct service.
