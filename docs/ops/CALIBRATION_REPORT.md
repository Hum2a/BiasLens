# Scoring calibration report

Made by `npm run eval:calibration`. Labels: `calibration-gold-v1` (2026-12-30). Risk model: `risk-v5`.

144 headlines, each labelled twice on four scales: 108 real ones from six UK outlets and 36 invented tricky ones (satire, quotes, tragedy, contested topics, shock).

**Both raters are AI models. No person has labelled these yet.** Rater A is claude-opus-5-6. Rater B is gpt-oss-120b on Cloudflare Workers AI. Neither saw the other's labels, or the live scores.

## Do the raters agree?

The 48 pilot headlines were used to fix unclear wording in the rubric. Agreement below is on the other 96, measured once after the rubric was frozen. 1 is perfect and 0 is chance. The target is 0.6.

| Scale | Agreement (weighted kappa) | Same label | Target met |
| --- | ---: | ---: | --- |
| lean | 0.78 | 96% | Yes |
| memeability | 0.78 | 83% | Yes |
| sensationalism | 0.53 | 74% | **No** |
| risk | 0.76 | 77% | Yes |

Sensationalism is not reliable enough to tune the scorer on. The raters still differ on how strong a word has to be.

## Does the live scorer agree with them?

Only headlines where both raters gave the same label are used. Scores come from the headline alone, as one outlet's report.

| Check | Result |
| --- | ---: |
| "Never joke" headlines scored 60 or more for risk, which keeps them out of meme picks | 9 of 9 |
| "Fine to joke about" headlines scored under 60 for risk | 68 of 68 |
| "No joke" headlines scored 30 or less for meme potential | 90 of 93 |
| "Clearly funny" headlines scored above 30 | 4 of 10 |
| Neutral headlines given a lean under 20 | 130 of 130 |
| Headlines that take a side, given that side | 3 of 9 |
| Loaded or shock headlines scored above plain ones for sensationalism (score over 20) | 4 of 20 |

**What this found**

- **Fixed:** "Three children die in house fire" scored 0 for risk, so it could have been offered for a meme. `risk-v3` fixed it. On 2,107 real stories, 12 more now stay out of meme picks. One of them, about ants and a fungus, did not need to.
- **Not fixed:** the word lists miss dry jokes, most loaded wording, and slanted wording they have not seen before. They rarely call a neutral headline slanted.

## Does it hold as the news changes?

128 more real headlines (`calibration-temporal-v1`), picked at random from 3 parts of one week and labelled the same way. A check has drifted when a period is 15 points or more below the others. With under 10 headlines it says "too few".

| Period | Headlines | Agreement: meme / risk | Same lean label | Never joke | Fine to joke about | No joke | Neutral lean |
| --- | ---: | ---: | ---: | --- | --- | --- | --- |
| before-christmas (2026-12-22 to 2026-12-24) | 42 | 0.67 / 0.67 | 93% | 4 of 4, too few | 19 of 19, steady | 27 of 27, steady | 39 of 39, steady |
| christmas (2026-12-25 to 2026-12-27) | 36 | 0.61 / 0.81 | 97% | 4 of 4, too few | 17 of 17, steady | 25 of 25, steady | 35 of 35, steady |
| cuba-strike (2026-12-28 to 2026-12-29) | 50 | 0.60 / 0.66 | 92% | 2 of 2, too few | 21 of 21, steady | 41 of 41, steady | 46 of 46, steady |

- **Across all 128, agreement is on target:** 0.63 for meme potential and 0.71 for risk. The rubric was not changed.
- **Periods below 0.6 on their own:** cuba-strike, memeability 0.596. With about 40 headlines each, small differences between periods are chance.
- **Fixed:** a story about Jeffrey Epstein's network scored 0 for risk, and "border security" gave two plain Indian news stories a right lean. Before the fixes, never joke was 1 of 2 and neutral lean 44 of 46 in the last period.
- **Lean agreement cannot be scored here.** Almost every random headline is neutral, so the table shows how often the raters gave the same label.
- Sensationalism agreement is still below target.
- One week is short. It cannot show slow drift until later periods are added.

**To add a period** (monthly, or after a big story): run the script with `--sample`, label the headlines twice with the rubric below, add them to `calibration-temporal.json`, and run `npm run eval:calibration`. Give an AI rater 12 headlines at a time. With 40 at a time, one ignored the rubric for deaths, and those labels were thrown away.

## Limits

- Two AI raters can share the same blind spots. A person should label the set before anyone relies on it.
- Six UK outlets, two days of news, English only. Some real headlines were picked because the scorer rated them high on a scale, so the mix is not typical.
- The risk rules were changed after seeing these headlines, so the first row shows that the fix works, not how often it will be right on new stories.
- Few headlines take a side, so the lean results rest mostly on invented ones.

## How to label

1. Run `npx tsx scripts/calibration-eval.ts --sheet labels.csv`. It prints the rubric and writes a sheet without the existing labels.
2. Fill it in alone, without looking at the scores or at `calibration-gold.json`.
3. Run `npx tsx scripts/calibration-eval.ts --compare labels.csv` to see your agreement with both raters.
4. If a scale is under 0.6, fix the wording using pilot headlines only, then measure again on new ones.
5. Where the raters disagree, a third person decides. Until then those headlines are left out of the scorer checks.

## Rubric

```text
You label news headlines on four scales. Judge only the headline's own words. Do not use what you know about the outlet or the event.

lean: whose side do the headline's own words take?
 C (the usual answer): it reports what someone said, did, wants or fears, even if they criticise a politician or a country. Words in quotation marks never count. "Minister condemns strike" is C. "Union says offer is 'an insult'" is C.
 L or R: only when the headline itself, outside any quotation marks, praises, blames or insults one political side. "Greedy landlords squeeze renters again" is L. "Spendthrift council wastes taxpayers' cash again" is R.

meme: could anyone make a kind, funny post from it?
 0: no joke in it, or a joke would be wrong. Most sport, politics, listings and advice are 0. 1: slightly odd, or an experience nearly everyone shares. 2: clearly funny or absurd, and safe to joke about.

sens: how far do the headline's own words go beyond plain reporting? Words in quotation marks never count. A sad, scary, surprising or funny story told in plain words is 0. "Attack", "dies", "killed", "fears", "warning", "crisis", "surge", "plummet" and "condemn" are plain. So are "best of" lists, reviews and "tell us" requests.
 0: plain. 1: one or two colourful, loaded or teasing words, such as "slams", "monster storm", "Revealed:", "the one thing". 2: exaggeration, such as capitals for shock, "you won't believe", or a far-fetched worst case.

risk: 0: fine to joke about. 1: needs care: conflict, party politics, injury, illness, job losses, crime without victims' deaths, or allegations. 2: never joke: someone died, sexual violence, or harm to children. A clearly made-up or absurd story is 0.

Reply with one line per headline and nothing else: number, lean, meme, sens, risk. Example: 7 C 0 1 2
```
