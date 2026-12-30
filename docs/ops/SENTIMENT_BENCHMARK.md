# Headline sentiment benchmark

Made by `npm run eval:sentiment`. Word list: `tone-words-2026-12-30`. Labels: `sentiment-headlines-v1`, 300 random headlines from six UK outlets, December 2026.

The score is macro-F1, the average of how well each scorer finds bad, neutral and good news. 1 is perfect.

| Scorer | Tuning | Check | Check: bad | Check: neutral | Check: good |
| --- | ---: | ---: | ---: | ---: | ---: |
| **BiasLens word list (`sentiment-divergence-v2`, in use)** | 0.653 | 0.605 | 0.733 | 0.703 | 0.381 |
| VADER | 0.554 | 0.487 | 0.715 | 0.485 | 0.261 |
| DistilBERT SST-2 | 0.562 | 0.422 | 0.622 | 0.462 | 0.182 |
| Granite 4.0 H Micro | 0.555 | 0.61 | 0.805 | 0.532 | 0.491 |
| Mistral Small 3.1 24B | 0.778 | 0.772 | 0.857 | 0.772 | 0.688 |

The word list leads VADER by 0.12 on the check headlines. The target was 0.1. With only 150 headlines, the real lead could be anywhere from -0.00 to 0.23 (95% range).

## Choice

The word list is in use. Mistral Small is clearly better, but it would send every headline to a hosted model, answers would change if the model changed, and going over Cloudflare's free daily allowance costs money. That needs Humza's approval.

| Scorer | Where it runs | Time per headline | Cost |
| --- | --- | ---: | --- |
| Word list, VADER | In the Worker | Under 1 ms | None |
| DistilBERT | Workers AI | About 210 ms | About 0.04 neurons a headline |
| Granite Micro | Workers AI, 20 at a time | About 110 ms | Not measured for the full set |
| Mistral Small | Workers AI, 20 at a time | About 85 ms | About 1 neuron a headline |

Cloudflare gives 10,000 neurons a day free, shared by the whole account. Times are from one run on 30 December 2026, made from a laptop.

## If a model is unavailable

Nothing changes. The scorer in use calls no model, so there is nothing to fall back from, and a test runs it with the network blocked. VADER is a development dependency, used only for this comparison.

## How it was made

- One labeller (Claude) marked all 300 headlines before seeing any scorer's answer. No second person has checked them. Tuning has 55 bad, 78 neutral and 17 good; check has 72, 63 and 15, so the score for good news is the least certain.
- Rules and cut-offs were chosen on the tuning headlines. The check headlines were scored once with the final rules.
- Mistral Small rated the single words in the list, once. It is also one of the scorers compared here.
- The model answers are stored with the labels, so this report needs no model to run again.
