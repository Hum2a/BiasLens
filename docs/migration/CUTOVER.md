# Moving from the old site to the new one

- **Tickets:** PRJ-6136 (comparison and cutover), PRJ-6132 (old behaviour recorded)
- **Checked:** 2026-12-30
- **Decision owner, and rollback owner:** Humza

## Result: go, with two steps left

The new site is already the only one running. The old site, `biaslens.vercel.app`, answers 503 (paused), and its newest article was from January 2025. Nothing sends visitors or agents to it.

A live side-by-side run is not possible: the old site is offline, its keys are treated as exposed, and its source accounts have not been checked. Instead, the archived 2025 scoring code was run on the same 2,107 stories as today's code (13 outlets, December 2026).

## Go criteria

| Criterion | Target | Result | |
| --- | --- | --- | --- |
| Coverage | At least as many working sources as the old site | 24 feeds on, all healthy. The old site had 8 sources, and its code could store links from at most 5 | Pass |
| Freshness | Newer than the old site | Updated three times a day. The old site stopped in January 2025 | Pass |
| Duplicates | Repeated stories are grouped | 578 stories sit in 154 groups that span more than one outlet. The old site had no grouping | Pass |
| Lean labels | Differences explained | Same label on 82% of stories. Explained below | Pass |
| Tone labels | At least as accurate as the old scorer | Macro-F1 0.605, old scorer 0.487, on 150 hand-labelled headlines | Pass |
| Top stories | Ranked for the reader | Ranked by preset. The old list had no ranking and came out in web address order | Pass |
| Rollback | Under 15 minutes | 9 seconds, measured on staging | Pass |
| Old links | Redirect to the new site | **Not done.** Needs the Vercel account | Left |
| Old keys | Revoked | **Not confirmed.** Needs the Firebase and Currents accounts | Left |

Neither step left affects the new site, so they do not block it.

## Why the scores differ

2,099 of the 2,107 stories have both sets of scores. Today's lean score runs from -100 to 100; for this table, -20 and 20 are the cut-offs.

| | Left | Centre | Right |
| --- | ---: | ---: | ---: |
| Old lean label | 365 | 1,727 | 7 |
| New lean score | 10 | 2,087 | 2 |

| | Bad | Neutral | Good |
| --- | ---: | ---: | ---: |
| Old tone label | 1,012 | 355 | 732 |
| New tone label | 752 | 1,157 | 190 |

- **Lean:** the old code called every plain Guardian story "Left" because of who published it. The new score starts from the words, shows its confidence and is never presented as a verdict.
- **Tone:** the old code called most stories good or bad news. The two agree on 51% of stories. See the [sentiment benchmark](../ops/SENTIMENT_BENCHMARK.md).

## Old behaviour that was not carried over

`fixtures/legacy/golden.json` records what the old Python code returns, bugs included. `scripts/legacy/scorer.ts` is a copy for comparison only, and a test stops any app from importing it. It gives the same lean label as the original on all 2,107 stories and the same tone on all but one.

| Old behaviour | Verdict |
| --- | --- |
| Counts "union" inside "European Union" and "reunion" as left-wing | Bug, dropped |
| Counts "regulation" inside "deregulation", so the word cancels itself out | Bug, dropped |
| Any mention of a party counts as support for it | Bug, dropped |
| New York Times stories never matched the outlet table, because the pipeline called it "NY Times" | Bug, dropped |
| Guardian stories lost their title and link, and New York Times stories their link, so neither could be saved | Bug, dropped |
| "Super League" counts as good news and "storm warning lifted" as bad news | Limit of VADER, replaced |
| Outlet lean table | Kept as a low-confidence starting point |

Humza approved dropping the old scorer and pipeline on 2026-12-28 ([ADR 0001](../adr/0001-new-build-vs-revive.md), [ADR 0005](../adr/0005-humza-decision-batch.md)).

## Runbook

Times are measured unless marked as an estimate.

| Step | Who | Time |
| --- | --- | --- |
| 1. Check `GET /api/v1/health`: status ok, not stale, all sources ok | Anyone | 1 minute |
| 2. Merge to `master`. Tests, database changes, deploy and live checks run by themselves | Maintainer | 2 to 3 minutes for the deploy |
| 3. In Vercel, point the old addresses at the new site: `/`, `/articles/:id` and everything else to `https://biaslens.humza.website/` (301), and `/api/articles` to `/api/v1/openapi.json` | Humza | 10 minutes (estimate) |
| 4. Check each old address with `curl -I`: one redirect, no loop | Anyone | 2 minutes (estimate) |
| 5. Revoke the old Firebase and Currents keys, then turn off public reads in Firestore | Humza | 15 minutes (estimate) |
| 6. Watch `/api/v1/health` through the next three scheduled updates | Maintainer | 24 hours |

There is no staged traffic shift. The two sites never shared an address, and the old one has no traffic to move.

**Old site during the window:** read-only. Nothing in this repository writes to Firestore, the pipeline was removed from `master`, and the code is frozen at the `legacy-2025-archive` tag. Do not turn it back on.

## Rollback

**Go back if any of these happen after a deploy:**

- the live checks fail
- `/api/v1/health` is not ok for 10 minutes
- a scheduled update empties or badly changes the story list
- a blocked or high-risk story reaches a pick

**How:** from `apps/api`, run `wrangler rollback <version> --env=""`. Find the version with `wrangler deployments list --env=""`. On staging on 2026-12-30 this took 9.2 seconds, and going forward again took 8.6. For a bad story update, use the [edition rollback](../ops/BACKUP_DR.md) instead.

Roll back to an earlier version of the new site. The old site is never the fallback.
