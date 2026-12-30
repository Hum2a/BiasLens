# Claim graph (PRJ-5659)

`claim-graph-v1`. `GET /api/v1/stories/:id/claim-graph` or the MCP tool `claim_graph`. It shows who supports, denies, checked or published each claim in a story. It takes a story or group id.

| Node | Link from a claim |
| --- | --- |
| `report` | `supports` (states it as fact), `refutes`, `reports` (passes on what someone said), `unclear` (does both) |
| `official` | `published_by`: what an official body itself published (`docs/ops/PRIMARY_SOURCES.md`) |
| `fact_check` | `checked_by`: close matches only. Uncertain ones wait for a person and are left out |
| `name` | `names`. A name also links to up to three other stories it is in (`also_in`) |
| `story_group` | `part_of` |

- Names come from the group's own reports, and only those linked to a public record are used. On 414 real cases this missed 37 (9%), mostly a surname used alone, such as "Trump".
- Every link has a `source` (who, and the rule that made it) and a time `at`.
- `orphans` lists every claim that only one report makes, with nothing for or against it. It covers the whole story, whatever the limit.
- `claimId` returns one claim and what it touches. `limit` is 10 claims by default, 25 at most, with at most 80 nodes. `truncated` says when something was left out.

## Why nothing is stored

The ticket asked for stored nodes. The graph is built on request instead, because every part is already stored and a second copy would go stale when a story is corrected, regrouped or withdrawn. It would also use up the daily limit on database writes. The same stories always give the same graph, so there is nothing to backfill.

## Results

On 2,405 real stories from 29 and 30 December, with 160 groups tried: 616 claims, 8 ms each in the middle, 20 ms for 95 in 100, and 75 ms at most. That is on one computer, without the time to read the database.

## Limits

- **586 of the 616 claims (95%) were orphans.** Outlets rarely word a claim alike, and matching is by words. An orphan often means "no match found", not "nobody else reports it". Matching by meaning needs the decision in ADR 0010.
- No fact-checks are loaded yet, so `checked_by` never appears (PRJ-5662).
- Links show who says what, not what is true.
