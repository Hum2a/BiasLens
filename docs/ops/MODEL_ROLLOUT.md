# Trying a new model or rule version safely (PRJ-5715)

Version `model-rollout-v1`, code in `apps/api/src/model-rollout.ts`. It covers the topic classifier. Other tasks can use the same steps once they have a second version to try.

## Stages

| Stage | What happens | What it needs |
| --- | --- | --- |
| `off` | Only the current version runs | Nothing. Takes effect at the next update |
| `shadow` | The new version also runs and is compared. Readers never see its answers | Nothing |
| `canary` | Its answers are used for a share of new stories (10% unless set). A story always falls on the same side | 200 stories over 2 shadow runs, the last without a problem |
| `full` | Its answers are used for all new stories | 100 stories over 2 canary runs, the last without a problem |

`full` is still a trial. To make a version permanent, change the code and add an entry to `docs/legal/RANKING_CHANGELOG.md`.

Reports count only if they compare the same version with the one that is live now.

## Automatic stop

The new version answers before any story is built or saved. If one of these is true, all its answers from that update are dropped, the current version is used, the stage goes to `off`, and a `model_rolled_back` alert is recorded:

- More than 5% of stories failed (or half of them, when fewer than 20 were tried).
- The share of stories with no topic rose by more than 10 percentage points.
- It changed the main topic for many more stories than it did in shadow (more than 15 percentage points).

In shadow the same checks only mark the report, which blocks promotion.

One update tries at most 300 stories and spends at most 10 seconds on it. If the trial code itself fails, the update goes on without it.

## Using it

`GET /api/v1/admin/model-rollout` shows the stage, the last 30 reports, and why the version may not move on yet. `POST` changes it, needs a reason, and is recorded in the audit log:

```json
{ "stage": "canary", "percent": 10, "reason": "Two clean shadow runs" }
```

A version that costs money is refused at every stage.

## What runs now

`topics-v2`, the rules used before `topics-v3`, runs in shadow on half of new stories. This gives a live comparison of the change and keeps this path exercised. It cannot be promoted, because it leaves far more stories without a topic: 66 to 161 of every 300 on stored live stories, against 8 to 33.

## Practice failures

`apps/api/test/model-rollout.test.ts` puts a version in use for every story, then makes it fail, find no topics, or change far too much. Each time, all 60 stories are still saved, none has the bad answer, and the stage is `off` when the update ends. This was practised in tests, not on the live site.

## Cost and speed

$0. The comparison took 0.05 to 0.15 seconds for 300 real stories on a PC. It writes one database row per update.

## Limits

- Cloudflare's clock stands still while code runs, so `ms` is 0 there for rules. It measures only calls to a model.
- Reports hold up to 5 example headlines each, visible to admins only.
- A comparison shows that two versions differ, not which one is right. Use the labelled headlines for that.
