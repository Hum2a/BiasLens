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

## Round 1, 31 December 2026

72 headlines from recent live stories, labelled by the same two AI raters, who did not see why each was picked. Labels: `fixtures/evals/calibration-rounds.json`.

**Did the picks find more problems?** Yes for risk and jokes, no for loaded wording.

| Reason | Picks with a problem | Random headlines with that problem |
| --- | ---: | ---: |
| `risk_near_cutoff` | 6 of 18 | 1 of 24 |
| `meme_near_cutoff` | 6 of 11 | 4 of 24 |
| `wording_unclear` | 10 of 19 | 10 of 24 |

**Do the raters agree on random headlines?** The target is 0.6.

| Scale | Round 1 (24) | Trial of new wording (96) |
| --- | ---: | ---: |
| risk | 0.94 | 0.82 |
| memeability | 0.44 | 0.57 |
| sensationalism | 0.47 | **0.28** |

- **Risk is reliable.**
- **Memeability** misses the target here, though the raters gave the same label 83% and 96% of the time. Very few random headlines are funny, so a few differences pull the figure down. On the main set, which has more funny ones, it is 0.78.
- **Sensationalism is not reliable.** Its rule was rewritten to ask for a word that could be swapped for a calmer one. That helped on headlines already seen and made things worse on 96 new ones, so the old wording stays. Do not tune or gate anything on this scale until people have labelled it.
- **Lean** cannot be scored, because almost every random headline is neutral.

**What it fixed.** "Tied, dragged and beaten: Jharkhand boy's public punishment for stealing Rs 500" scored too low for risk, so it could have been offered for a meme. `risk-v5` fixes it.

## Limits

- All labels so far come from two AI models. A person has not labelled any.
- English headlines only.
- A risky headline that scores 0 is not a close call, so only the random third can catch it.
