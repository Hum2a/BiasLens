# Versioning, changelog and compatibility matrix

- **Ticket:** PRJ-5919
- **Status:** v1.0.0, 2026-12-28

## Versioned surfaces

| Surface | Current | Policy |
| --- | --- | --- |
| REST API | `/api/v1` | Path-major versioning. Additive changes allowed in v1; breaking changes require `/api/v2` with overlap + migration note (see AGENT_GUIDE versioning policy). |
| MCP tools | JSON-RPC `2025-06-18` (also accepts `2025-11-25` initialize) | Tool names stable; additive fields/optional args allowed; renames keep old name as alias ≥1 version (`reserve_story` → `claim_story`). Schema in `tools/list`. |
| `MemeBrief` contract | `1.0` (`contractVersion`) | Breaking schema changes require new contract version + migration note; handoff producer/consumer pin version. |
| Scoring rubrics | `scores-v1`, `lean-v1` | Changes bump version + `docs/legal/RANKING_CHANGELOG.md` + eval gate. |
| Presets | `presets-v2` | Weight changes bump `PRESET_VERSION` + changelog. Needs a saved readout: `npm run ranking:readout` (PRJ-6209). |
| CLI | `biaslens-cli 1.0.0` (`--version`) | SemVer; breaking flags/commands = major, new commands/options = minor, fixes = patch. |
| TypeScript SDK | `SDK_VERSION = 1.0.0`, `SDK_API_VERSION = v1` | SemVer; tracks REST `/v1`; breaking request/response types = major, additive methods = minor. |
| D1 schema | `migrations/0001_init` + expand-contract | Additive columns/tables first; deploy compatible Worker; contract later. Never destructive in same deploy. |
| Archive | `legacy-2025-archive` tag / `archive/legacy-python-firebase` | Frozen; never modified. |

## Compatibility matrix (v1.0.0)

| Component | Requires API | Contract | Notes |
| --- | --- | --- | --- |
| `@biaslens/cli` 1.0.0 | `/api/v1` | MemeBrief 1.0 | Commands match REST parity docs; retries safe with Idempotency-Key. |
| `@biaslens/sdk` 1.0.0 | `/api/v1` | MemeBrief 1.0 | Supports `getStories`, `claimBatch`, admin key flows available via REST. |
| Meme site handoff | `/api/v1/handoff` or `getBrief` | MemeBrief 1.0 | Deep link opaque token; expires ≤6h; 410 when expired/takedown. |
| Reader UI | `/api/v1/feed`, `/health`, `/sources/health` | — | Static SPA; API additive changes only in v1. |

## Changelog

- **1.0.0 (2026-12-28):** initial new-build release — API `/v1` (REST + MCP), MemeBrief `1.0`, rubrics `scores-v1`/`lean-v1`, presets `presets-v1`, CLI 1.0.0, TS SDK 1.0.0, D1 schema `0001_init`.
- Process: every PR updates root `CHANGELOG.md` (Unreleased/next); deprecations announced in docs + `Sunset`/`Deprecation` headers ≥30 days ahead; release tags `vX.Y.Z` on master; never rewrite master history.
- **Enforcement (PRJ-5935):** `npm run check:changelog` runs in CI on every push/PR. Any change touching `packages/shared/src/schemas.ts`, `schemas/*.json`, `packages/core/src/brief.ts`, `apps/api/src/app.ts`, `apps/api/src/mcp.ts` or `migrations/*.sql` fails unless `CHANGELOG.md` is updated in the same change; any `migrations/*.sql` change also requires an entry in the Migration notes below.

### Release notes checklist (per API/brief version)

Publish with each tagged release (`vX.Y.Z`):

1. API surface added/changed/removed (REST paths, MCP tools, request/response fields) and whether it is additive within `/v1` or requires `/v2`.
2. `MemeBrief` contract version (`1.0`, etc.), rubric versions (`scores-v1`, `lean-v1`, `emotions-v1`), preset version (`presets-v1`) and any eval/golden fixture updates.
3. D1 migration(s) applied by `deploy.yml`, expand/contract compatibility window, and rollback/forward-fix note.
4. SDK/CLI versions and compatibility matrix row updates.
5. Deprecations with `Sunset`/`Deprecation` dates (≥30 days notice).

## Migration notes

D1 migrations run automatically from `migrations/*.sql` during `deploy.yml` (`wrangler d1 migrations apply`) before the Worker deploy. Policy: additive/expand first (`ALTER TABLE ... ADD COLUMN` with null/default), keep the Worker compatible with the previous schema, and contract only in a later release. D1 has no down-migrations: rollback is a forward fix plus Worker rollback to the previous version (new columns stay in place, ignored by old code).

| Migration | Change | Compatible API / brief | Notes |
| --- | --- | --- | --- |
| `0001_init` | Base tables: articles, story_clusters, cluster_articles, claims, feedback, api_keys, idempotency, usage | `/api/v1`, MemeBrief 1.0 | Initial schema; all later changes are additive. |
| `0002_daily_usage` | Daily per-key usage counters | `/api/v1` | Additive; old Worker ignores table. |
| `0003_claim_rescue_feedback_angles` | Claim rescue/heartbeat, feedback angle fields | `/api/v1` | Additive nullable columns; feedback fields optional. |
| `0004_webhooks_subscriptions` | Webhook subscriptions + delivery/event tables | `/api/v1` | Additive; subscriptions endpoints optional for consumers. |
| `0005_queue_shares` | Shared queue links, events | `/api/v1` | Additive; public `/?queue=<token>` handoff page reads new API. |
| `0006_scheduled_post_slots` | `target_slot` on claims/handoffs | `/api/v1`, MemeBrief 1.0 | Optional field; DST-aware Europe/London validation in API. |
| `0007_agent_profiles_audit` | Key profile columns + admin audit table | `/api/v1` | `/api/v1/me` and `/api/v1/admin/audit` additive. |
| `0008_corrections_feed` | Corrections/retractions table | `/api/v1` | `/api/v1/corrections` + dossier `corrections` additive; old snapshots unaffected. |
| `0009_provenance_language_status` | Story provenance/language columns, cluster `status_since`/`status_signals_json` | `/api/v1`, MemeBrief 1.0 | Additive optional fields (`provenance`, language fields, `statusSince`/`statusSignals`, brief `clusterStatus`). |
| `0010_summary_staleness` | Cluster `summary_as_of`, `summary_version`, `summary_material_hash`, `summary_stale`, `summary_stale_since` | `/api/v1`, MemeBrief 1.0 | Additive nullable columns; stale summaries are withheld (`summary: null`, `summaryFallback: "headline_only"`, brief `summaryStatus`) until admin refresh. |
| `0011_geo_translation_uk_keyphrases` | Story `geo_json`, `translation_json`, `uk_relevance_json`; cluster `keyphrases_json` | `/api/v1`, MemeBrief 1.0 | Additive nullable JSON columns; optional fields (`geo`, `translation`, `ukRelevance`, `keyphrases`) on story/cluster/brief payloads. |
| `0012_topics_entities_sentiment` | Story `topic_labels_json`, `sentiment_json` (entities reuse `entities_json`); cluster `topic_counts_json` | `/api/v1`, MemeBrief 1.0 | Additive nullable JSON columns; optional fields (`topicLabels`, `sentiment`, `entities` mentions/confidence, cluster `topicCounts`) on story/feed/brief payloads. |
| `0013_bullets_variants` | Cluster `bullets_json`, `bullets_as_of`, `bullets_version`, `bullets_material_hash`, `bullets_stale`, `bullets_stale_since`, `summary_variants_json` | `/api/v1`, MemeBrief 1.0 | Additive; grounded bullets are withheld on material updates until admin refresh regenerates them; variants stored per cluster. |
| `0014_satire_syndication_roles` | Story `satire_json`, `syndication_json`; cluster `source_roles_json`, `syndication_groups_json`, `corroboration_credits` | `/api/v1`, MemeBrief 1.0 | Additive nullable columns; satire excluded from factual corroboration, syndication groups count once, authority score/source roles exposed in feed/full dossier. |
| `0015_merges_overrides_uncertainty` | Story `uk_calendar_hooks_json`, `personas_json`; new tables `cluster_merges`, `cluster_cannot_links`, `label_overrides` | `/api/v1`, MemeBrief 1.0 | Additive columns/tables for reversible merges (with snapshots + cannot-links), editorial label overrides (audit/expiry), UK calendar hooks and personas. |
| `0016_numeric_claims_corroboration` | Story `numeric_claims_json`; cluster `corroboration_json` | `/api/v1`, MemeBrief 1.0 | Additive nullable JSON columns; numeric claims/vague quantifiers + independent corroboration origin graph (ownership/syndication/copy) exposed in feed/full dossier/full brief; check-worthiness and verdict taxonomy live inside existing scores/evidence payloads. |
| `0017_fandom_novelty_angle` | Story `fandom_json`, `novelty_json`; cluster `angle_novelty_json` | `/api/v1`, MemeBrief 1.0 | Additive nullable JSON columns; fandom relevance (community size/cadence, deep-cut/surface, spoilers) and corpus novelty on stories, angle-novelty on clusters; controversy direction/brand-safety live inside `scores_json`. |
| `0018_ownership_archive_cost_incidents` | Story `ownership_json`, `raw_hash`; cluster `syndication_graph_json`; `raw_archive` columns (`source_id`, `content_type`, `encoding`, `original_bytes`) + `raw_archive_links`; new tables `agent_cost_events`, `agent_job_kills`, `incidents`, `incident_updates` | `/api/v1`, MemeBrief 1.0 | Additive nullable columns/tables; ownership + syndication graph exposure, raw archive metadata/restore/purge (admin), agent cost analytics/kill switch (admin), status page + incident approval workflow. |
| `0019_tracing_reputation` | `claims.request_id`, `handoffs.request_id`, `audit_events.request_id` (+ index); new table `reputation_resets` | `/api/v1`, MemeBrief 1.0 | Additive nullable request-id columns for end-to-end tracing; reputation reset markers. Abuse flags, reputation scores and weekly digests are derived from claims/feedback at read time. |
| `0020_source_quarantine` | New table `source_quarantines` | `/api/v1`, MemeBrief 1.0 | Additive table for source feed outage/poisoning quarantine records (admin quarantine/release, ingestion skip, feed/search rebalance, status-page banner). |
| `0021_outlet_appeals` | New table `outlet_appeals` | `/api/v1`, MemeBrief 1.0 | Additive table for outlet correction/label appeals with verified contact, SLA due timestamp, decision/resolution, reviewer and label history. |
| `0022_meme_fingerprints` | New table `meme_fingerprints` | `/api/v1`, MemeBrief 1.0 | Additive table for meme-level fingerprint dedupe (cluster/story/agent/format/angle/caption hash/handoff id) and cooldown history; `POST /api/v1/handoff` returns `409 DUPLICATE_MEME`/`409 COOLDOWN_ACTIVE` with prior references, admin `GET /api/v1/admin/memes/fingerprints`; old Worker ignores table. |
| `0023_handoff_caption_sync` | `handoffs` caption/version/history columns; `claims` caption columns; `feedback` caption variant/style columns | `/api/v1`, MemeBrief 1.0 | Additive nullable/defaulted columns for caption edit-back sync (`caption`, `caption_version`, `caption_history_json`), claim caption mirror (`caption`, `caption_version`, `caption_updated_at`) and caption A/B feedback joins; `PATCH /api/v1/handoffs/:handoffId/caption`, `GET /api/v1/handoffs/:handoffId/link`, feedback `captionVariantId`/`captionStyle` and summary `byCaptionStyle` are additive; old Worker ignores columns. |
| `0024_story_visual` | `articles.visual_json` column | `/api/v1`, MemeBrief 1.0 | Additive nullable JSON column persisting `visual-potential-v1` scores/structures/evidence per story; optional `story.visual` / `brief.visual` fields; old Worker ignores column. |
| `0025_ingest_dlq` | New table `ingest_dlq` | `/api/v1`, MemeBrief 1.0 | Additive table for failed ingestion fetches/items with replay/discard lifecycle (`ingest-dlq-v1`), admin list/replay/discard endpoints and audit events; old Worker ignores table. |
| `0026_feed_auto_disable` | `feeds.auto_disabled_at`, `feeds.auto_disabled_reason` columns | `/api/v1`, MemeBrief 1.0 | Additive nullable columns for stale/failure auto-disable state (`source-lifecycle-v1`), admin re-enable and source health exposure; retention plan/sweep admin endpoints are additive; old Worker ignores columns. |
| `0027_dsar_requests` | New table `dsar_requests` | `/api/v1`, MemeBrief 1.0 | Additive table for privacy DSAR export/erasure requests (`dsar-v1`) with deadlines, export hash, deletion summary, backups timetable and status lifecycle; admin DSAR endpoints/audit events are additive; old Worker ignores table. |
| `0028_feed_url_redirect_tracking` | `feeds.final_url`, `feeds.redirect_count` columns | `/api/v1`, MemeBrief 1.0 | Additive nullable columns for feed URL redirect tracking (`feed-url-audit-v1`), persisted on successful polls and exposed in source health (`finalUrl`, `redirectCount`, `urlChanged`); old Worker ignores columns. |
| `0029_api_key_usage_ledger` | `api_keys.label` column + new table `api_key_usage` | `/api/v1`, MemeBrief 1.0 | Additive nullable key label and per-key/per-day request ledger (`api-key-usage-v1`: requests, writeRequests, lastUsedAt); admin key usage endpoint/list enrichment is additive; old Worker ignores column/table. |
| `0030_feed_velocity_cadence` | `feeds.items_per_hour` column | `/api/v1`, MemeBrief 1.0 | Additive nullable velocity signal persisted on successful polls for adaptive cadence (`adaptive-cadence-v1`) and exposed in source health; old Worker ignores column. |
| `0031_meme_jobs_artifacts` | New tables `meme_jobs`, `meme_artifacts` | `/api/v1`, MemeBrief 1.0 | Additive meme job/artifact lineage tables (`meme-artifact-v1`: template/version, input story/cluster ids, caption/model version, R2 keys, dimensions, moderation status, licence/attribution, expiry); meme artifact endpoints/audit are additive; old Worker ignores tables. |
| `0032_meme_outcomes` | New table `meme_outcomes` | `/api/v1`, MemeBrief 1.0 | Additive per-story/claim outcome feedback table (`meme-outcome-v1`: state drafted/posted/performed/flopped, posted link, bucket-only public view, metrics stored privately for bucketing, note); outcome endpoints/calibration notes are additive; old Worker ignores table. |
| `0033_claim_reviews` | New table `claim_reviews` | `/api/v1`, MemeBrief 1.0 | Additive versioned ClaimReview records (`claim-review-v1`: source id, URL, claim, original rating, internal verdict taxonomy category, rule/confidence, provenance, supersedes); fact-check registry/ingest/list endpoints are additive; old Worker ignores table. |
| `0034_cluster_timeline_updates` | New tables `cluster_versions`, `update_events` | `/api/v1`, MemeBrief 1.0 | Additive cluster snapshots for material-change/what-changed diffs and cursor-based updates feed (`timeline-events-v1`, `material-change-v1`, `what-changed-v1`, `updates-feed-v1`, `historical-links-v1`); timeline/updates/related endpoints and MCP tools are additive; old Worker ignores tables. |
| `0035_ai_cost_events` | New table `ai_cost_events` | `/api/v1`, MemeBrief 1.0 | Additive per-article/per-cluster AI cost events (`ai-cost-accounting-v1`: task/provider/model/tokens/calls/cache hit/usd/savedUsd/day + provenance) for admin dashboard/reconciliation and bundle cost summary; old Worker ignores table. |
| `0036_usage_ledger` | New tables `usage_ledger`, `usage_runs`, `usage_alerts` | `/api/v1`, MemeBrief 1.0 | Additive free-tier usage ledger and hard budget gate; old Worker ignores tables. |
| `0037_source_registry_admin` | New table `source_registry_revisions` | `/api/v1`, MemeBrief 1.0 | Additive registry snapshots from admin edits. The old Worker ignores the table and keeps using the seed. The new Worker uses the seed until the first admin edit, and also if the table is missing. |
| `0038_activity_index` | New index `idx_audit_action` on `audit_events` | `/api/v1`, MemeBrief 1.0 | Additive index for the public activity feed (`activity-v1`); old Worker is unaffected. |
| `0039_runtime_settings` | New table `runtime_settings` | `/api/v1`, MemeBrief 1.0 | Additive store for settings changed at runtime (kill switches); old Worker ignores it. |
| `0043_event_groups` | `story_clusters.grouping_json` column, unique index `uq_claims_active_cluster` on `claims` | `/api/v1`, MemeBrief 1.0 | Additive nullable column with how well each group holds together (`same-event-v2`). One active claim per event: if several stories in a group are claimed when it runs, all but one claim is released. The old Worker ignores the column, and gets an error instead of a second claim on the same event. |
| `0042_drop_unused_search_index` | Drops `articles_fts` and its triggers | `/api/v1`, MemeBrief 1.0 | Nothing reads the index. It blocked D1 exports. Rebuildable from `articles`. |
| `0041_read_model_editions` | New tables `read_model_editions`, `read_model_edition_rows` | `/api/v1`, MemeBrief 1.0 | Additive undo copies for the last 6 story updates; old Worker ignores them. |
| `0040_content_reports` | New table `content_reports` | `/api/v1`, MemeBrief 1.0 | Additive table for anonymous reader reports, decisions and appeals; old Worker ignores it. |
| `0045_review_decisions` | New table `review_decisions` | `/api/v1`, MemeBrief 1.0 | Additive record of what reviewers decided about automatic calls (`review-inbox-v1`); old Worker ignores it. |
| `0044_ranking_snapshots` | New tables `ranking_snapshots`, `ranking_snapshot_parts` | `/api/v1`, MemeBrief 1.0 | Additive saved rankings (`ranking-snapshot-v2`), rebuilt if missing; old Worker ignores them. |
| `0046_live_window` | New index `idx_articles_source` | `/api/v1`, MemeBrief 1.0 | Additive index for reading one outlet's stories; old Worker ignores it. |
| `0047_story_versions` | New table `story_versions` and three triggers on `articles` | `/api/v1`, MemeBrief 1.0 | Additive: keeps wording an outlet replaced (`story-versions-v1`). Old Worker ignores it, and the triggers still work. |
| `0048_source_suggestions` | New table `source_suggestions` | `/api/v1`, MemeBrief 1.0 | Additive: outlets readers asked for (`source-suggestions-v1`). Old Worker ignores it. |
| `0049_agent_tasks` | New table `agent_tasks` | `/api/v1`, MemeBrief 1.0 | Additive: tasks given to agents (`agent-tasks-v1`). Old Worker ignores it. |
| `0050_meme_disclosure` | New column `meme_artifacts.disclosure_json` | `/api/v1`, MemeBrief 1.0 | Additive: the AI or satire label for an exported meme (`impersonation-v1`). Old rows work it out from the caption. Old Worker ignores it. |
| `0051_admin_mfa` | New table `admin_mfa` and trigger `audit_events_no_rewrite` | `/api/v1`, MemeBrief 1.0 | Additive: a second step for admin and moderator keys (`admin-mfa-v1`). Audit records can no longer be changed, except to erase a name. Old Worker ignores the table and never breaks the rule. |
| `0052_agent_strikes` | New table `agent_strikes` | `/api/v1`, MemeBrief 1.0 | Additive: strikes, pauses, suspensions and appeals for agents (`strikes-v1`). New error codes `AGENT_PAUSED` and `AGENT_SUSPENDED` (403) on calls that change something. Old Worker ignores the table. |
| `0053_meme_performance` | New tables `meme_performance`, `weight_proposals` | `/api/v1`, MemeBrief 1.0 | Additive: meme results with the scores each story had, and weight changes waiting for a decision (`performance-attribution-v1`). Old Worker ignores them. |
| `0054_picture_first_seen` | New table `picture_first_seen` | `/api/v1`, MemeBrief 1.0 | Additive: the first story seen with each feed picture (`picture-dates-v1`). Old Worker ignores it. |

**Without a migration:** `taxonomy-v2` (PRJ-6061) adds the topics `crime` and `emergencies`. Clients that list topics by hand should accept new values; nothing was removed or renamed.

**Pending/upcoming migrations:** record each new migration here in the same PR (CI enforces `docs/api/VERSIONING.md` changes alongside `migrations/*.sql`).
