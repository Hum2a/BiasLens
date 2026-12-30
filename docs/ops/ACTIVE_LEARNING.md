# Choosing headlines to label (PRJ-5818)

`active-learning-v1`, `packages/core/src/activeLearning.ts`. Labelling takes a person's time, and most headlines are plain news the scorer already gets right. This picks the ones most likely to show a problem.

## What it picks

| Share | Reason | How |
| ---: | --- | --- |
| 25% | `risk_near_cutoff` | Risk scores nearest 60, the line for meme picks |
| 15% | `meme_near_cutoff` | Meme potential nearest 30 |
| 27% | `wording_unclear` | A small model learned from the labels so far disagrees with the scorer about loaded wording |
| 33% | `random` | Drawn from all the news first |

- **Random picks are not optional.** Only they show how the scorer does on ordinary news. Never work out an accuracy figure from the other picks.
- No outlet fills more than a sixth of a batch. A headline already labelled is never picked again.
- The small model only chooses what to label. It never scores a story.

## Does it work?

Tested on headlines labelled earlier, over 200 draws of 32. The figure is the share of picks where the raters differed, or the scorer was wrong, on the scale the reason is for.

| Reason | 128 headlines from one week | Any headline there | 60 random headlines from the first set | Any headline there |
| --- | ---: | ---: | ---: | ---: |
| `risk_near_cutoff` | 31% | 24% | 32% | 17% |
| `meme_near_cutoff` | 27% | 18% | 56% | 27% |
| `wording_unclear` | 40% | 26% | 55% | 27% |

So a pick is worth roughly 1.3 to 2 random ones. Nothing tried found slanted headlines better than chance, because so few take a side. The method was chosen on these same headlines, so expect a little less on new ones.

## One round

1. Export recent stories, as described in `scripts/calibration-eval.ts` under `--sample`.
2. `npx tsx scripts/calibration-eval.ts --pick stories.json 72 round-2 outdir` writes a blank sheet and a key. The key says why each headline was picked. **Raters must not open it.**
3. Two raters fill in the sheet alone, using the rubric in `CALIBRATION_REPORT.md`. Give an AI rater 12 headlines at a time.
4. Compare the raters. If a scale is under 0.6 on the random picks, fix its wording and measure again on new headlines.
5. Add the labels to the set, so the next round learns from them.

Do a round when the scorer or rubric changes, or once a month.

## Limits

- All labels so far come from two AI models. A person has not labelled any.
- English headlines only.
- A risky headline that scores 0 is not a close call, so only the random third can catch it.
