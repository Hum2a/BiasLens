# Trying a new ranking on readers (PRJ-6209)

Version `ranking-experiment-v1`. Code: `packages/core/src/rankingExperiment.ts` and `apps/api/src/ranking-experiment.ts`.

There are two ways to change the weights of a preset. Both need a fairness readout.

## The readout

Both orders are ranked from the same stories. The first 60 are compared, and a story counts for less the lower it is listed. A trial stops if one of these is crossed:

| What | Usual limit | Highest a plan may set |
| --- | --- | --- |
| Share of left, centre, right or unknown outlets, either way | 5 points | 10 points |
| Stories worded far to one side: rise | 5 points | 5 points |
| Share of any one topic, either way | 15 points | 25 points |
| Stories with a risk score of 60 or more: rise | 2 points | 5 points |
| Share of the most shown outlet | 45% | Set by the plan |
| Rise in that share (`minTopOutletShareGuard`) | 5 points | Set by the plan |

Fewer than 20 listed stories also stops it, because shares of so few say nothing.

## 1. A trial on readers

`/api/v1/admin/experiments/ranking`, admin key. `GET` shows the trial, each slot and the result so far.

1. **Register.** `{"step":"register","plan":{…}}`. The plan is the template from `/api/v1/admin/experiments/template` plus `preset`, `weights` and `slotHours` (8 unless set). Weights left out are 0. The reply has a readout and a `planHash`. The plan cannot be edited after this, so nobody can change the goal once results are in.
2. **Start.** `{"step":"start","planHash":"…","fairnessReview":"…"}`. A person writes down what they saw in the readout. It is refused if any limit is crossed.
3. **Stop.** `{"step":"stop","reason":"…"}`, at any time. It also ends by itself after `durationDays`.

**Randomisation.** We keep nothing that identifies a reader, so we cannot split readers into two groups. Time is split instead. Slots come in pairs, one with each order, and chance decides which comes first. Everyone sees the same order at the same moment.

**Automatic stop.** Limits are checked each time the ranking is made, before anyone sees it. If one is crossed, readers get the current order and the trial is over. If the trial cannot be read, they also get the current order.

**Readers are told.** The feed says a new order is being tried, and `rank_stories` returns `experiment`.

**Result.** The only main goal a trial can have is `source_diversity`: how many outlets lead the stories, counted as if each had an equal share. After at least 30 slots (`minimumSampleSize`) the result says more varied, less varied, or no clear difference (sign test, 5%).

A good result changes nothing by itself. To keep the weights, use the second way.

## 2. A change in the code

1. Change the preset, bump `PRESET_VERSION` and add an entry to [RANKING_CHANGELOG.md](../legal/RANKING_CHANGELOG.md).
2. Run `npm run ranking:readout -- --stories stories.json --write` with recent real stories. It saves only shares in `docs/ops/ranking-readout.json`, never headlines.
3. If a limit was crossed, write in `accepted` who agreed and why.

CI fails without this (`apps/api/test/ranking-readout-gate.test.ts`). `--try '{"preset":"breaking","weights":{…}}'` tests an idea without changing anything.

## Tried on real stories

1,839 stories in 1,330 groups, 27 to 29 December 2026.

| Change | Readout | Outlets, now to new |
| --- | --- | --- |
| `breaking`: variety 5% to 10% | Within limits | 5.1 to 4.9 |
| `balanced`: variety 15% to 20%, freshness 30% to 25% | Within limits | 4.2 to 3.9 |
| `balanced`: variety 15% to 25%, meme potential 20% to 10% | Stopped: risky stories 34% to 40% | 4.2 to 3.9 |
| `balanced`: freshness only | Stopped: left 29% to 23%, unknown 65% to 75%, risky 34% to 38% | 4.2 to 5.8 |
| `meme-hunt`: meme potential 60% to 70% | Within limits | 4.8 to 4.6 |
| `deep-dive`: authority 20% to 25% | Within limits | 3.3 to 3.4 |

More weight on the `diversity` factor made the list **less** varied. That factor scores how many outlets cover one story, not how many different outlets are in the list.

## Limits

- **Political balance is mostly unknown.** Of the 27 outlets switched on, only The Guardian (left) and NPR (centre) have a recorded lean, and none leans right. A change could favour one side among the other 25 and the lean check would not see it. The limits on outlets are the only protection there.
- Reader understanding, corrections and clicks are not measured, so their limits in the plan are not checked. The reply lists them under `notMeasured`.
- Slots next to each other share many stories, so 30 slots are worth less than 30 separate tests.
- Only the plain ranking of the chosen preset changes. Requests with filters or their own weights, search, and a meme pick that has run through the saved list keep the current order.
- Other copies of the Worker may show the trial order for up to a minute after a stop, and pages may be cached a little longer.
- The check in CI covers presets. Changes to how scores are worked out are covered by the changelog rule only.
- No trial has run on the live site.
