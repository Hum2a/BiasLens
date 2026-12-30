# Story timeline, material changes, what-changed diffs, updates feed and historical context (PRJ-5700, PRJ-5701, PRJ-5702, PRJ-5704, PRJ-5705)

- **Versions:** `timeline-events-v1`, `material-change-v1`, `what-changed-v1`, `updates-feed-v1`, `historical-links-v3`, `story-versions-v1`, `omissions-v1`, `cluster-snapshot-v1` (`packages/shared/src/timelineUpdates.ts`).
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

`GET /api/v1/clusters/:id/related?minConfidence=0.55&includeWeak=true` (MCP `get_related_stories`) links clusters that name the same people or places. A name is a capitalised word that never appears without its capital in the text to hand, so "Get" no longer counts, and a name in more than 3% of stories counts for less. Shared headline words, topics and time add to the confidence. Labels: `follow_up` (Follow-up, reported later), `earlier` (Earlier report), `reaction` (Reaction), `same_inquiry` (Same inquiry), `sequel` (Sequel), `anniversary` (Anniversary) and `same_names` (Same people or places). Each link has `story` with its headline, page, outlet count and difference in wording. Each link carries `sharedEntities`, `sharedTopics`, `daysApart`, `confidence` (0–1), `weak` flag and provenance. Weak links (confidence < threshold) still show confidence and are excludable via `includeWeak=false` or a higher `minConfidence`; unrelated clusters and self are excluded. Bundled as `bundle.historicalContext`.

## Headline changes (`assessEdit`, PRJ-5625)

A story keeps its id when an outlet rewrites it, so the new wording used to replace the old. Migration `0047_story_versions` adds a trigger that keeps the old headline and excerpt. It writes only when one of them changed and the new copy is more recent, so a rollback is not recorded as an edit. Old wording is deleted with the story, or when it is taken down.

An edit is `material` when a number, date, outcome, name or level of certainty changed, when it was negated, or when words were swapped for others with a different meaning. Adding, removing or reordering words is `minor`. For excerpts only a changed number or outcome counts. Classing happens when read, so a better rule applies to old edits too.

| Labelled set (`fixtures/labels/`) | Correct |
| --- | --- |
| `headline-edits` (used to write the rule) | 46 of 48 |
| `headline-edits-unseen` (used once to change it) | 21 of 24 |
| `headline-edits-unseen-2` (never used to change it) | 26 of 30 (87%) |

The pairs are invented and one labeller (Claude) labelled them. Three of the four misses in the last set called a harmless rewording material. Check against real edits once some have been collected.

`GET /api/v1/stories/:id/versions` (MCP `get_story_versions`) returns every wording. `GET /api/v1/clusters/:id/timeline` has `coverage`: each report, material edits only, and corrections, in time order. BiasLens reads feeds three times a day, so it misses edits made and replaced in between.

## What some outlets leave out (`findOmissions`, PRJ-5949)

`GET /api/v1/clusters/:id/omissions` (MCP `get_omissions`) lists names at least two outlets put in a headline or summary and at least one does not, with links to both. `clear` needs three outlets and enough text from the others to judge. The full article may still have the name, and the response says so.

## Briefing (PRJ-5957)

`/briefing/:id` is a page made for printing or "Save as PDF". `GET /api/v1/clusters/:id/briefing.md` is the same in Markdown. Both have source links, times in UTC, headline changes and how to read the figures.

## Limitations

- Fixtures are synthetic/small; live shadow-sample calibration and labelled predecessor-pair accuracy remain external dataset/eval work.
- Material-change rules are deterministic heuristics (not semantic claim understanding); numeric/report text changes outside supplied snapshots are not inferred automatically from feeds.
- Snapshot ingest is admin-driven until an ingestion hook populates versions; feed events are persisted for material changes/corrections only (no live alerts/webhook delivery wired yet).
- API/MCP exposure covers bundle fields + dedicated endpoints/tools; historical-linking computation loads current clusters/stories at read time and is bounded by `limit`.

## Verification

`apps/api/test/timeline-updates.test.ts` covers date parsing, dedupe/ordering/citations/fallback, material vs cosmetic/format-only diffs, exact what-changed lists + explicit no-material-change, feed pagination/no-duplicate replay/filters/corrections, related-link labels/confidence/weak exclusion, snapshot schema rejection, admin ingest idempotency + non-admin 403, bundle fields, REST/MCP parity and docs/changelog/migration contracts.
