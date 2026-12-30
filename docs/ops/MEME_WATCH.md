# Watching memes for trouble (PRJ-6208)

`meme-spikes-v1` (`packages/shared/src/memeSpikes.ts`). It tells reviewers. It never hides or removes anything.

## What it watches

| Step | Where it comes from |
| --- | --- |
| Made | `POST /api/v1/meme-artifacts` |
| Posted | `POST /api/v1/meme-outcomes` with a `postedUrl`, or feedback with `outcome: posted`. Each address counts once |
| Reported | Readers' reports about the story the meme came from |

BiasLens is only told what agents send it. It does not see shares on other sites, or a meme nobody told it about.

## When it raises an alert

- **Busy:** in the last hour, 10 memes made or 5 posted about one story, and three times that story's usual hour.
- **Urgent:** 3 reports in the last hour, or 2 reports in a day about a story whose memes are already posted.

A story is raised once in 6 hours, unless it goes from busy to urgent. Anyone can send a report, so a few false ones can cause an alert. That costs a reviewer a look, nothing more.

## How fast

The check runs as each meme, post or report arrives, not at the next update. The alert is sent straight after. `apps/api/test/meme-watch.test.ts` runs the drill: the request that crosses the line also delivers the signed alert to the reviewer's address, well inside the 15-minute target. The drill uses a stand-in receiver.

If the reviewer's address is down, the message waits for the next retry, which may be hours. The alert is still on the reviewer page at once.

## Getting alerts

1. Use a key with `moderate` and `subscriptions:write`, or an admin key.
2. Add a webhook with `POST /api/v1/subscriptions` (`docs/api/WEBHOOKS.md`). Alerts arrive as `meme.spike`.

Until a reviewer does this, alerts are seen only on the reviewer page, which refreshes every five minutes while open.

## Reviewer page

Open the site at `#review` with a reviewer key, then "Memes to watch". The same data is at `GET /api/v1/admin/meme-watch`. It opens by itself when something is urgent. It shows the last 30 days: how many memes were made, posted, did well and were withheld, and the risk of each template.

**Template risk** is the share of a template's memes that reviewers withheld. A meme still up, on a story whose report was upheld, counts half. Templates with few memes are pulled towards 5%, and those with under 5 get no score. 15 is raised, 30 is high.

## Limits

- The limits (10, 5 and 3 an hour) are judgement. There has not been enough real activity to set them from data.
- Reports are about stories, not single memes, so they cannot say which meme was the problem.
- The page counts the latest 500 memes and 1,000 posts, and says when there were more.
