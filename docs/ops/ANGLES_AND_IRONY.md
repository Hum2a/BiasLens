# Story angles and irony (PRJ-5636, PRJ-5684)

Both read only the headline and web address, when a story is asked for. Nothing is stored, so they work on every story already held, and changing a rule needs no re-run. Neither changes ranking.

## Angles: `coverage-angle-v1`

`GET /api/v1/clusters/:id/bundle` and the MCP story bundle list the angles in a story under `coverageAngles`. Each has a count and its best headline: the one with the most meme potential, then the newest. Each member also has a `coverageAngle`. The older `angle` field on a member is its political lean and has not changed.

| Angle | Meaning |
| --- | --- |
| `news` | What happened. Also used when nothing else fits |
| `reaction` | What people say or do in response |
| `analysis` | What it means, or what comes next |
| `explainer` | Background, an answer to a question, a guide or a list |
| `live` | A rolling page |
| `opinion` | A named writer's or the paper's own view |

Results on real headlines (`fixtures/evals/coverage-angle.json`). The target was 80%.

| Set of 100 | Right |
| --- | --- |
| Tuning | 94 |
| Check (read before the rules were written) | 90 |
| Blind (not seen before) | 87 |

After the blind run, four phrases were added and one was corrected. It now gets 93 of those 100, but that is no longer a fair test.

**Limits.** About three quarters of headlines are plain news, so always answering "news" would get 74 of the blind 100. On that set the first version found 15 of the 26 other pieces, and none of the 3 analysis pieces. Analysis without a telling phrase is counted as news. One labeller (Claude).

## Irony: `irony-v1`

Looks for phrases such as "What could possibly go wrong?", and always counts satire. At 0.6 or more, the tone and emotion scores in the bundle, story and feed get `reliable: false` and a confidence of at most 0.2. The scores are not flipped, because a headline alone does not show what was meant. From 0.3 to 0.6 it says `possible` and changes nothing.

- **Real stories:** on 2,405 from 29 and 30 December it flagged two, both rightly.
- **Invented sincere look-alikes:** 0 of 23 flagged, such as "What went wrong with the Mars lander".
- **Invented sarcasm with a telling phrase:** all 15 found. The rules and these examples have the same author, so this proves little.
- **Invented sarcasm without one:** 0 of 8 found, such as "Heroic MP completes entire day of work".

So a flag can be trusted, but no flag does not mean a headline is sincere.
