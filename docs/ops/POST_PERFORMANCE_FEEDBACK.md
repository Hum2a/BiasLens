# Post-performance feedback ingestion (PRJ-5899)

- **Version:** `post-performance-v1` (`packages/shared/src/postPerformance.ts`).
- **Exposure:** admin `POST /api/v1/admin/post-performance/import` accepts `{rows:[...]}` or `{csv:"..."}` and returns normalised/joined records + summary It is a preview unless the body has `save: true`.

## Metrics model

Inputs (manual/API/CSV) keyed by meme fingerprint or handoff/post id: `postId`, optional `fingerprint`, `handoffId`, `storyId`, `clusterId`, `agent`, `angleId`, `formatId`, `platform`, `postedAt`, `measuredAt`, `likes`, `comments`, `shares`, `saves`, optional `accountBaseline` and `source`. `normalisePostMetrics` validates required IDs/non-negative metrics/date order and computes:
- **Joins:** every record carries `joins {storyId, clusterId, handoffId, agent, angleId, formatId}` and `postKey` (`fp:<fingerprint>` or `post:<platform>:<postId>`).
- **Normalisation:** weighted engagement = `likes + 2×comments + 3×shares + 2×saves`; engagement per hour over post age (min 10 min); baseline engagement per day from supplied account baseline or defaults (`DEFAULT_ACCOUNT_BASELINE`); `relativePerformance = engagementPerHour / baselinePerHour`; `normalisedScore = 0..100` from relative performance capped 0..2 × 50.
- **Stale metrics:** flagged `stale:true` with `staleReason` when `now - measuredAt > staleAfterHours` (default 72h); future/old measuredAt before postedAt rejected.
- **Provenance:** version, rule, day bucket, ingested timestamp; idempotency key `perf:<postKey>:<measuredAt ISO>` and deterministic `recordId`.

## Import idempotency & CSV

`ingestPostPerformance(existing, rows, {now})` dedupes by idempotency key across existing and within-batch rows, returning `added`, `duplicates`, `invalid` with indices/errors (invalid rows never abort valid ingestion). `parsePostPerformanceCsv(csv)` reads header columns (required `postId,postedAt,likes,comments,shares,saves`) into rows with line-level errors. Repeated CSV/API uploads of the same post/measurement are no-ops.

`buildPostPerformanceSummary(records)` aggregates count, average `normalisedScore`, stale count and latest measurement by story/angle/format plus totals/platforms.

## Limitations

- Nothing reads Instagram by itself. Someone exports the figures and sends them in.
- Normalisation is heuristic (weighted engagement vs baseline/day) and should be calibrated against real account data; stale/CSV fixtures are synthetic.

# From results to weights (PRJ-5829 to PRJ-5832)

`performance-attribution-v1` (`packages/shared/src/performanceAttribution.ts`), migration `0053_meme_performance`. Admin key only, and there are no MCP tools for it.

1. **Send results.** `POST /api/v1/admin/post-performance/import` with `save: true`, up to 20 rows at a time. Each row needs `storyId`, `formatId` and `reach` (accounts that saw it) to count in the report. `follows` is optional. Send each post about three days after it went up. Sending the same measurement twice saves it once.
2. **Read the report.** `GET /api/v1/admin/post-performance/report` says which of the five memeability subscales went with better results.
3. **Put weights forward.** `POST /api/v1/admin/weight-proposals`. Refused with `NOT_ENOUGH_EVIDENCE` and the reason while the results are too few or too mixed.
4. **Decide.** `POST /api/v1/admin/weight-proposals/:id/decide` with `approved` or `rejected` and a reason. One decision each, and it goes in the audit log.
5. **Ship.** Approval changes no score. Someone edits `MEMEABILITY_WEIGHTS`, raises `MEMEABILITY_VERSION`, and adds a line to `docs/legal/RANKING_CHANGELOG.md` naming the proposal. No code reads an approved proposal, so weights cannot change any other way.

Scores are saved with the result, as they are at the time of import, because stories are deleted later. Import within a few days of the story.

## How the report works

| Problem | What it does |
| --- | --- |
| Results take time to come in | Uses one reading per post, the one nearest 72 hours, between 48 hours and 14 days |
| Some posts reach more people | Result is (likes + 2 x comments + 3 x shares + 2 x saves + 4 x follows) per person reached. Posts with little reach are pulled towards the account's usual result, as if 200 more people had seen them |
| One post goes viral | Results are on a log scale and capped at 3 spreads from the middle post |
| Some formats always do better | Each post is compared only with others in the same format. A format with one post is left out |
| Subscales move together | Ridge regression on all five at once |
| Chance | 99% range from 1,000 resamples. A subscale counts only if the whole range is on one side of zero |
| Fitting noise | New weights must order posts they were not fitted on better than the current ones do (five folds) |

There is no suggestion below 40 usable posts, or without 3 formats of 5 or more posts. No weight moves by more than a fifth of itself at a time.

## Replaying a ranking preset (PRJ-5900)

`preset-replay-v1`. `GET /api/v1/admin/post-performance/report?preset=meme-hunt` does the same for the weights that rank stories. Add `{"preset":"meme-hunt"}` when putting them forward.

- `ordering` is how well the preset's order matches how the posts did, from -1 to 1. 0 is no better than chance.
- `lift` for each weight is how much worse that order gets without it. Below zero, the order is better without it.
- `verdict` is `helps` or `hurts` only when the effect is clear. Go by this, not by a small lift.
- Each result is saved with the ranking inputs at the time of posting, because freshness falls every hour. Results saved before 30 December 2026 have none and are left out.
- The risk penalty and safety limits are not replayed and must never be tuned this way.

On 200 made-up accounts of 60 posts where no weight matters, 11 suggested a change. With one weight that matters (1.5 times better per spread), 182 of 200 found it with 60 posts and all 200 with 150.

## What was tested

Made-up accounts, where the right answer is known (400 for each line, `apps/api/test/performance-loop.test.ts` keeps the main cases):

| Account | Posts | Suggested a change |
| --- | --- | --- |
| Nothing matters | 60 / 150 | 6% / 6% (should be none) |
| Only the format matters | 60 / 150 | 5% / 5% (should be none) |
| Nothing matters, one viral post | 60 | 5% (should be none) |
| Relatable posts do 1.5 times better per spread | 60 / 150 | 93% / 100% (should be all) |

So when nothing matters, about 1 report in 20 still suggests a change by chance. That is one reason a person decides.

## Limits

- **No real results have been sent yet**, so nothing here says which subscale matters.
- It shows what went with better results, not what caused them.
- Only stories someone chose to make memes from are in it. It cannot say how the others would have done.
- The subscales are the weights' inputs. Memeability also has a separate boost for the strongest hook, which this does not tune.
- What a comment, share, save or follow is worth is a judgement, not measured.
