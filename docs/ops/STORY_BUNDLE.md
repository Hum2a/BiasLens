# Story bundle API and MCP output for clusters (PRJ-5641)

- **Version:** `story-bundle-v1`, contract `1.0` (`packages/shared/src/storyBundle.ts`).
- **API:** public `GET /api/v1/clusters/:id/bundle?limit=1..100&cursor=&sourceId=` (also accepts a story `st_...` id; cached max-age 30s/swr 60s).
- **MCP:** tool `get_story_bundle { id, limit?, cursor?, sourceId? }` returns the same structure in `structuredContent` (and JSON text).
- **Purpose:** give agents story structure once instead of making them re-derive it from flat headlines.

## Bundle shape

| Field | Contents |
| --- | --- |
| `bundleId` | Stable deterministic `sb_<16 hex>` derived only from cluster id (FNV-1a 64-bit) |
| `contractVersion` / `bundleVersion` | `1.0` / `story-bundle-v1` |
| `clusterId`, `cluster` | Cluster id + full `clusterView(full)` (scores, bias, bullets, summary variants, roles, syndication) |
| `representativeHeadline`, `representativeStoryId` | Representative headline + story id (with label overrides applied where present) |
| `firstSeenAt`, `lastSeenAt`, `sourceCount`, `confidence` | Cluster window/source/confidence metadata |
| `summary`, `summaryStale`, `summaryAsOf`, `summaryVersion` | Summary with staleness fallback (`null` if stale) |
| `labels` | `explainStoryLabels(story, cluster)` label explanations |
| `viewpointDiversity` | `viewpoint-diversity-v1` contested/consensus assessment, stance distribution, balance gap warnings (settled topics report consensus, not false balance) — see `docs/ops/DIVERSITY_RANKING_VIEWPOINT.md` |
| `headlineVariants` | `headline-variant-v1` grouping of cluster member headlines with first/last seen and bias drift — see `docs/ops/HEADLINE_VARIANTS.md` |
| `outcomeCalibration` | `meme-outcome-v1` aggregate downstream outcome calibration note/counts for cluster member stories — see `docs/ops/MEME_OUTCOMES.md` |
| `rankingFeatures` | `scores {memeability,virality,freshness,risk,diversity,authority}`, `bias {median,min,max,spread,bySource}`, confidence/sourceCount + `sourceRoles` |
| `sources[]` | Per source: `sourceId`, `sourceName`, `count`, `reliability {version,tier,tierLabel,score,provisional}` |
| `membersBySource[]` | Per source count + member ids (grouped) |
| `membersByPerspective[]` | Group by bias lean band (`left`/`centre`/`right`/`unknown`) with member ids |
| `members` | Paginated: `{limit, cursor, nextCursor, returned, total, hasMore, items[]}`; items sorted by sourceId, then publishedAt desc, then story id; each item has stable `id`/`stableId`, source, title/excerpt/url, publishedAt/firstSeenAt, `perspective`/`angle`, topics, bias `{score,label,confidence}`, risk/memeability, reliability summary |
| `claims` | `{total, active, items[]}` for the cluster/members (`claimId, storyId, agent, intent, status, createdAt, expiresAt, targetSlot`) |
| `provenance` | `{version, contractVersion, bundleId, generatedAt, rules[], inputs{clusterId, representativeArticleId, memberIds, claimCount, sourceIds}}` |
| `filters` | Echoes `sourceId` filter; `endpoint` |

Pagination uses opaque base64 offset cursor (`cursor` invalid -> 400); `limit` clamps to 1..100 (default 20); unknown cluster/story -> 404, takedown -> 410. Member `sourceId` filter applies before pagination/counts. Bundle is deterministic for a given store snapshot and has no random/time-based ids.

## Known gaps

- No persisted snapshot/history of bundles; generated on request from current store state (`generatedAt` marks snapshot time).
- Member “angle” is the member's bias lean band proxy; richer framing-angle ids live on briefs, not per-story records yet.
- Claims list is a snapshot capped at 50 most recent for size; cluster `members` paging covers all member ids in provenance inputs.
- **Tests:** `apps/api/test/reliability-story-bundle.test.ts` covers stable bundle id, shape/provenance, pagination/no-overlap/cursor validation, source filter, limit clamp, unknown 404, reliability tiers in sources, MCP tool list/call, docs/changelog.
