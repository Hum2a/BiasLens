# Publisher ownership & syndication graph (PRJ-5707)

- **Version:** `ownership-graph-v1` and `syndication-graph-v1` (`packages/shared/src/ownership.ts`, `packages/core/src/syndication.ts`, `packages/core/src/corroboration.ts`).
- **Purpose:** stop sister titles under one owner (or one wire agency) from counting as independent voices in corroboration, diversity/independence counts and MCP story selection.

## Outlet → owner mapping with effective dates + sources

`OWNERSHIP_GROUPS` lists the static owner groups (News UK, Reach plc, Guardian Media Group, Telegraph Media Group, DMG Media, Independent Digital, Evening Standard, BBC, Reuters, AP, AFP, Al Jazeera, NPR, Sky News, ITV, RNZ, ABC AU). `OWNERSHIP_HISTORY` adds dated edges (`effectiveFrom` inclusive, `effectiveTo` exclusive) with a provenance `source` per edge:

| Source(s) | Owner | Effective from | Effective to | Source |
| --- | --- | --- | --- | --- |
| `daily-express`, `express` | Northern & Shell | 1998-01-01 | 2018-02-26 | Northern & Shell ownership record (fixture reference) |
| `daily-express`, `express` | Reach plc | 2018-02-26 | — | Reach plc acquisition of Northern & Shell titles (2018) |
| `the-observer`, `observer` | Guardian Media Group | 1993-06-01 | — | Guardian Media Group ownership of The Observer |
| `the-times`, `the-sun` | News UK | 1981-02-13 | — | News UK ownership record |
| `daily-mirror`, `mirror`, `daily-star`, `manchester-evening-news`, `liverpool-echo` | Reach plc | 2000-01-01 | — | Reach plc (formerly Trinity Mirror) ownership record |
| `daily-mail`, `mail-online`, `metro`, `metro-uk` | DMG Media | 1970-01-01 | — | DMG Media / Associated Newspapers ownership record |

`inferOwnershipGroup({ sourceId, sourceName, publisherOwnership, at })` resolves in order:

1. **Dated history edges** whose `sourceIds` match `sourceId` (or a `sourceId-` prefix) and whose effective range contains `at` (defaults to now).
2. **Static registry** by `sourceId` prefix or by publisher ownership/name alias (e.g. `publisherOwnership: "Reach plc"` maps an unmapped title to `reach`).
3. **Fallback** `independent:<sourceId|name>` (unmapped outlets stay independent rather than being mis-grouped).

Every resolution returns provenance: `version`, `groupId`, `groupName`, `matched` (`history:…` / `source:…` / `owner:…`), `effectiveFrom`, `effectiveTo`, `source`, `asOf`. Processing is deterministic (no model), so re-ingest/backfill overwrites stories with the same values idempotently.

`ownershipGraphAt(at)` returns the whole graph at a date: each owner's `sources[]` (all dated edges with `active` flags and `source` provenance) plus `activeSourceIds`, so historical ownership changes are auditable. It is exposed on `GET /api/v1/sources` as `ownershipGraph` and resolved per story as `story.ownership` (persisted in `articles.ownership_json`, migration `0018_ownership_archive_cost_incidents`).

**Fixture:** `fixtures/evals/ownership-eval.json` (14 labelled cases) checks exact `groupId`/`groupName` at dates including the 2018-02-26 boundary; tests also cover the graph at 2017 vs 2020.

## Syndication relationships

Each cluster carries `syndicationGroups` (PRJ-5619) and `syndicationGraph` (`syndication-graph-v1`, persisted in `story_clusters.syndication_graph_json`):

```json
{
  "version": "syndication-graph-v1",
  "edges": [{ "groupId": "sg_…", "agency": "Reuters", "sourceIds": ["bbc-news", "the-guardian"], "storyIds": ["st_…"], "attribution": "Wire copy credited to Reuters", "confidence": 0.9 }],
  "agencyOutlets": { "Reuters": ["bbc-news", "the-guardian"] },
  "provenance": { "version": "syndication-graph-v1", "rule": "each syndication group yields one edge from origin agency/wire credit to member outlets; agencyOutlets indexes outlets per agency; shared uncredited copy groups have agency=null" }
}
```

## Independence counts & exposure

- **Corroboration** (`buildIndependentCorroboration`): each source is resolved through the dated ownership graph at the time of its earliest member story (`publishedAt ?? fetchedAt`), so Daily Express + Daily Mirror in 2017 count as two independent origins (Northern & Shell vs Reach plc) while the same pair in 2020 collapses to one `owner_group` origin. Origins include `ownerGroup` plus `ownershipSource`, `effectiveFrom`, `effectiveTo`.
- **Cluster diversity**: `cluster.scores.diversity` uses the number of independent owner groups (`inferOwnershipGroup(...).groupId` per source at member time) instead of raw outlet count; same-owner sister titles score lower than cross-owner coverage.
- **Exposure:** full dossier `story.ownership`, feed items `ownership` + `syndicationGraph`, full cluster views `syndicationGraph`, `GET /api/v1/sources` `ownershipGraph`. Compact pick bundles stay lean.
- **Failure isolation:** pipeline ownership/syndication/corroboration enrichment is wrapped so a failure never blocks ingestion or headline-only ranking.
- **Tests:** `apps/api/test/ownership-archive-cost-incidents-vulns.test.ts` — fixture accuracy, boundary dates, historical corroboration collapse, graph exposure, diversity comparison, syndication graph edges.
