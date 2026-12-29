# Story timeline, material changes, what-changed diffs, updates feed and historical context (PRJ-5700, PRJ-5701, PRJ-5702, PRJ-5704, PRJ-5705)

- **Versions:** `timeline-events-v1`, `material-change-v1`, `what-changed-v1`, `updates-feed-v1`, `historical-links-v1`, `cluster-snapshot-v1` (`packages/shared/src/timelineUpdates.ts`).
- **Persistence:** migration `0034_cluster_timeline_updates` adds `cluster_versions` and `update_events`; `MemoryStore` and `D1Store` implement save/get/list methods.
- **Cost/privacy:** deterministic, offline metadata-only extraction from headline/excerpt/publish timestamps; no article bodies, no publisher images, no paid AI/API calls ($0).

## Timeline event extraction (`extractTimelineEvents`)

Parses explicit dates (`parseEventDate`: ISO `YYYY-MM-DD`, `12 March 2026`, `March 12, 2026`, `DD/MM/YYYY`) from headline/excerpt metadata, otherwise falls back to the member publish date (`method:"publish-time-fallback"`). Repeated reporting of the same event (same event date + normalised report text) is merged with deduplicated citations across outlets. Events are ordered by **event time** (not publish time), each cites ≥1 source (`citations[]` with memberId/sourceId/headline/url/publishedAt), carry stable `eventId` (`evt_<hash>`), confidence and provenance. Members with no parseable date and no publish date are skipped; empty input returns `[]`. Pure/idempotent for backfill re-runs.

API/MCP: `GET /api/v1/clusters/:id/timeline` (story or cluster id) and MCP `get_story_timeline`; bundled as `bundle.timeline`.

## Material-change detection (`detectMaterialChange`)

Diffs two `ClusterVersionSnapshot`s (claims, numbers, verdicts, lifecycle) into typed reasons: `claim_added`, `claim_removed`, `claim_changed`, `number_added`, `number_removed`, `number_changed`, `verdict_added`, `verdict_removed`, `verdict_moved`, `lifecycle_changed`. Any of these => `material:true` with reasons/change lists; headline-only punctuation/case edits => `material:false, cosmetic:true`; formatting-only numbers (`1,000` vs `1000`) => no change. **Cosmetic edits do not trigger timeline entries or alerts** (`buildUpdateEventFromChange` returns `null`).

## What-changed diff summaries (`buildWhatChanged`)

`GET /api/v1/clusters/:id/what-changed?since=<ISO>` (MCP `get_what_changed`) compares the latest stored snapshot at/before `since` with the current latest snapshot and returns `materialChanges[]` (`type`, `claimId`/`key`, before/after, description), `fromVersion`/`toVersion`, `provenance`. Empty/unchanged diffs return explicit `hasMaterialChanges:false`, `noMaterialChange:true`, `materialChanges:[]` and summary `No material change...`; cosmetic-only diff sets `cosmeticOnly:true`. Invalid `since` -> 400.

## Admin snapshot ingest (`POST /api/v1/admin/clusters/:id/versions`)

Admin-scoped (403 for non-admin). Validates `parseClusterSnapshotInput` (400 on invalid headline/version/capturedAt/claims/numbers/verdicts/arrays), assigns next version when omitted, stores snapshot idempotently (duplicate version returns `idempotent:true, applied:false` and does not emit another event), computes material change vs previous, emits/stores an update event only when material, writes audit `cluster.version_recorded`, and returns `snapshot`, `materialChange`, `whatChanged`, `updateEvent`.

## Cursor updates feed (`GET /api/v1/updates`, MCP `get_updates`)

`paginateUpdatesFeed` merges stored `update_events` plus derived correction events (`buildCorrectionUpdateEvent`, deterministic `upd_<hash>` by correctionId), deduplicates by `eventId`, filters by `topic`/`entity` (case-insensitive), and returns newest-first pages (`eventAt desc, eventId desc`) with opaque cursor `${eventAt}|${eventId}`. Replaying from `nextCursor` yields no duplicates or gaps for a stable event set; `hasMore`/`nextCursor` stop cleanly; invalid cursor/since -> 400. Event kinds: `material_change`, `verdict_move`, `correction`, `timeline_event`; each carries citations, topics/entities, reasons and provenance.

## Historical context linking (`linkHistoricalContext`)

`GET /api/v1/clusters/:id/related?minConfidence=0.55&includeWeak=true` (MCP `get_related_stories`) links clusters via shared entities/topics plus event cues into relationship labels: `follow_up` (Follow-up), `sequel` (Sequel), `anniversary` (Anniversary), `same_inquiry` (Same inquiry). Each link carries `sharedEntities`, `sharedTopics`, `daysApart`, `confidence` (0–1), `weak` flag and provenance. Weak links (confidence < threshold) still show confidence and are excludable via `includeWeak=false` or a higher `minConfidence`; unrelated clusters and self are excluded. Bundled as `bundle.historicalContext`.

## Limitations

- Fixtures are synthetic/small; live shadow-sample calibration and labelled predecessor-pair accuracy remain external dataset/eval work.
- Material-change rules are deterministic heuristics (not semantic claim understanding); numeric/report text changes outside supplied snapshots are not inferred automatically from feeds.
- Snapshot ingest is admin-driven until an ingestion hook populates versions; feed events are persisted for material changes/corrections only (no live alerts/webhook delivery wired yet).
- API/MCP exposure covers bundle fields + dedicated endpoints/tools; historical-linking computation loads current clusters/stories at read time and is bounded by `limit`.

## Verification

`apps/api/test/timeline-updates.test.ts` covers date parsing, dedupe/ordering/citations/fallback, material vs cosmetic/format-only diffs, exact what-changed lists + explicit no-material-change, feed pagination/no-duplicate replay/filters/corrections, related-link labels/confidence/weak exclusion, snapshot schema rejection, admin ingest idempotency + non-admin 403, bundle fields, REST/MCP parity and docs/changelog/migration contracts.
