# ADR 0008: Pipeline stages, and what happens when one fails (PRJ-6068)

- **Status:** Accepted
- **Date:** 2026-12-30
- **Drill:** `npm run pipeline:drill -- --env staging`, report in `docs/ops/PIPELINE_DRILL_REPORT.md`

## Context

Stories go from publisher feeds to a ranked list that readers and agents use. One broken feed, or a run that dies half-way, must not stop the other outlets or leave a half-written ranking. We have a $0 budget and three updates a day.

## Decision

One scheduled Worker runs every stage in order. There is no queue. A run takes up to about 90 seconds, D1's daily write limit matters more than time, and one process makes the all-or-nothing publish simple. The message contracts for queues exist (`docs/ops/PIPELINE_QUEUE_CONTRACTS.md`) and stay unused until a run no longer fits in one Worker.

```mermaid
flowchart LR
  cron[Schedule or admin] --> gate{Budget left and<br/>updates switched on?}
  gate -- no --> skip[Skip and record why]
  gate -- yes --> fetch[Fetch each feed]
  fetch -- feed fails --> dlq[(Failed feeds and items)]
  fetch --> archive[(Raw copy, 30 days)]
  fetch --> normal[Parse, normalise]
  normal -- item crashes --> dlq
  normal --> dedupe[Dedupe] --> cluster[Group by event] --> score[Score]
  score --> check{Update looks sane?}
  check -- no --> keep[Keep the current stories,<br/>fetch the feeds again next time]
  check -- yes --> publish[(Publish in one transaction)]
  publish -- database error --> keep
  publish --> rank[(Rank every preset and save)]
  rank --> serve[Site, API, MCP, meme picks]
  publish -. admin rollback .-> undo[(Last 6 updates)]
  dlq -. admin replay .-> fetch
```

| Stage | Gives the next stage | Safe to repeat because | If it fails |
| --- | --- | --- | --- |
| Gate | Permission to run | It only reads | The run is skipped and recorded |
| Fetch | Feed items, 2 MB and 10 to 12 seconds at most per request | Feeds answer "not modified" | Only that feed is skipped. Its error goes to the failed list, and it is switched off after repeated failures |
| Archive | Hash of the raw feed | Files are named by their hash | Logged. The run goes on |
| Parse | Items with title and link | Same input, same output | Counts as a fetch failure of that feed |
| Normalise | Story with a fixed id, clean link and short excerpt | The id comes from outlet and link | Only that item is left out and added to the failed list |
| Dedupe, group | Stories in groups | Stored stories keep their id and group | These look at all stories together, so the run stops and nothing is published |
| Score | Versioned scores | Same words, same scores | The story keeps its last scores and is flagged as out of date (ADR 0009) |
| Check | Yes or no | It only reads | Too many stories without a headline, link or score: nothing is published and an alert is recorded |
| Publish | A new edition | Unchanged rows are not written | The transaction is undone. Readers keep the previous edition, and the feeds are fetched in full next time |
| Rank | One saved ranking per preset | A new one replaces the old | The first reader's request makes the ranking |

**States of a run** (`usage_runs.status`): `running`, then `ok` or `error`. If Cloudflare stops a run, its row stays `running`. The next run marks it `killed` and records an alert. Runs skipped for budget are recorded as alerts.

## Targets

- One run uses under 20 seconds of CPU. The limit is 120 (`[limits]` in `apps/api/wrangler.toml`).
- One run finishes in under 2 minutes.
- A story reaches readers within 7 hours of the outlet publishing it during the day, and within 10 hours overnight. That is the gap between updates. The daily write limit, not the pipeline, prevents running more often.
- Site caches show a new edition within 2 minutes.

## Consequences

- A crash while grouping stops the whole update. The previous stories stay up and the next run starts again from the feeds.
- If a feed drops a story before the next successful run, that story is missed. The raw copy still has it when the fetch itself worked.
- Feeds are marked as read only after their stories are published. A failed or killed run therefore costs one extra full fetch, not stories.
- Stories that a feed repeats unchanged are not worked out again. This halved the CPU time of an update.
- Move fetching to a queue when a run passes 60 seconds of CPU, or when outlets must be polled at different times of day.
