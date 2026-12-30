# Ranking contract for agents (`ranking-contract-v1`)

- **Tickets:** PRJ-5731, PRJ-5735
- **Code:** `packages/shared/src/rankingContract.ts`, `packages/core/src/ranking.ts`
- **Test:** `packages/core/test/ranking-contract.test.ts` reads the worked example from this page, so the two cannot disagree.
- **See also:** [RANKING.md](RANKING.md) for what each score means, [ADR 0008](../adr/0008-pipeline-stages.md) for what happens when a stage fails.

## What an agent can rely on

1. **Same input, same order.** The same stories, preset, weights and clock always give the same list.
2. **`rankingKey` names a ranking.** Two replies with the same key hold the same stories in the same order. A different key does not prove the order changed. The key covers the whole ranking, before `limit` cuts it.
3. **Every place can be checked.** `composite` is the sum of `contributions` times `riskAdjustment.multiplier`. Contributions are rounded to two decimals, so allow a difference of 0.05.
4. **Mistakes are refused.** An unknown weight, a weight outside 0 to 1, or an unknown preset gets a 400 that names the field.
5. **Nothing is guessed.** A story group with a missing or impossible score is left out and counted in `invalidCount`. This is `null` when the list was saved earlier, because the count is not saved.
6. **`contractVersion` changes when any of this does.** Changed weights change `presetVersion` instead.

## Request

`POST /api/v1/rank`, or `rank_stories` over MCP. Every field is optional.

| Field | Values |
| --- | --- |
| `preset` | One of the presets in `GET /api/v1/presets`. Default `balanced` |
| `weights` | Replaces the preset's weight for the factors you name. 0 to 1 each. All weights are then scaled to add up to 1 and rounded to two decimals |
| `filters` | Same as search |
| `limit` | 1 to 100, default 20 |
| `mode` | `compact` or `full` |
| `explain` | `false` leaves out `contributions` in compact mode |

Factors: `freshness`, `virality`, `memeability`, `diversity`, `riskInverse`, `absurdity`, `fandom`, `positivity`, `authority`, `confidence`, `ukRelevance`. Each runs from 0 to 100. `riskInverse` is 100 minus risk.

To get one story ready to use, call `pick_for_meme`. It starts from this same ranking, then skips risky, claimed and already used stories.

## How the order is made

1. Leave out hidden, withdrawn and archived groups, and those that do not match the filters.
2. Leave out groups with invalid scores.
3. Leave out groups with risk 85 or more.
4. Add up weight × score for each factor.
5. Multiply by the preset's risk multiplier if risk reaches its limit (60 in most presets, 30 in `wholesome` and `safe-viral`). News presets do not do this when violence is the only risk.
6. Sort by the result, then freshness, then virality, then the group seen first, then the group id.
7. If one story leads two groups, keep the higher one.

## What makes each stage safe to repeat

| Stage | Key | Same key means |
| --- | --- | --- |
| Raw copy | Hash of the feed file | The same file |
| Story | `story.id`, from the outlet and the item's id or link | The same article, even if its headline was edited |
| Group | `cluster.id`, from its first story. Later updates keep it | The same event |
| Scores | `scores.inputsHash`, from the scoring rules' version, words, outlet, time published, topics, spread and number of outlets | The same scores, except those that change with age: freshness, virality and check-worthiness |
| Ranking | `rankingKey` | The same stories in the same order |
| Brief | `briefId`, from the story, preset, claim and hour | The same brief request within that hour |

Freshness, virality, memeability and risk are worked out again when a list is made. That is why the ranking key is built from the scores used, not from `inputsHash`.

## Worked example

Score confidence is 50 for every story.

| Story | Freshness | Virality | Memeability | Risk | Diversity | `balanced` | `breaking` | `meme-hunt` |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| A | 92 | 25 | 38 | 5 | 0 | 48.7 | 63.95 | 44.95 |
| B | 88 | 62 | 64 | 65 | 50 | 39.87 | 46.2 | 33.9 |
| C | 80 | 58 | 87 | 5 | 35 | 68.4 | 70.05 | 78.65 |
| D | 76 | 70 | 55 | 45 | 70 | 67.05 | 73.6 | 62.2 |
| E | 95 | 80 | 50 | 92 | 30 | left out | left out | left out |

- `balanced`: C, D, A, B
- `breaking`: D, C, A, B
- `meme-hunt`: C, D, A, B

C under `balanced`: 0.30×80 + 0.25×58 + 0.20×87 + 0.15×35 + 0.05×95 + 0.05×50 = 68.4.

B has risk 65, so its score is multiplied by 0.6 (0.5 in `meme-hunt`). E is over 85, so it is never listed.
