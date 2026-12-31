# Embedding model benchmark (PRJ-5628)

- **Result:** embeddings group reports of one event better than word matching. Best: Qwen3 Embedding 0.6B combined with word matching.
- **Status:** not in use. Word matching (`same-event-v2`) stays live. The model was approved on 31 December 2026 but waits for outlets that allow it. See ADR 0010.
- **Run on:** 30 December 2026, Cloudflare Workers AI, 374 labelled headlines (`fixtures/evals/same-event-gold.json`)

## Results

F1 combines how many grouped pairs are right with how many same-event pairs were found. Limits were chosen on the tuning set. The table is sorted by the average of both sets, because the tuning set is the harder one: mostly one very large story, the US strikes on Cuba.

| Method | Tuning F1 | Check F1 | Unrelated pairs joined (both sets) |
| --- | ---: | ---: | ---: |
| **Qwen3 0.6B with word matching** | 0.868 | 0.981 | 0 |
| BGE-M3 with word matching | 0.778 | 0.962 | 1 |
| BGE Large, headline and excerpt | 0.731 | 0.962 | 1 |
| BGE Large with word matching | 0.711 | 0.981 | 1 |
| Qwen3 0.6B, headline and excerpt | 0.756 | 0.936 | 6 |
| BGE Small with word matching | 0.755 | 0.913 | 3 |
| BGE Small, headline and excerpt | 0.762 | 0.866 | 1 |
| BGE Base with word matching | 0.627 | 0.981 | 1 |
| BGE-M3, headline and excerpt | 0.624 | 0.911 | 1 |
| BGE Base, headline and excerpt | 0.491 | 0.900 | 1 |
| Word matching, live today | 0.273 | 0.854 | 1 |
| TF-IDF alone | 0.173 | 0.521 | 0 |

"With word matching" averages the model's similarity with the live word score, half each. Headlines alone were less reliable: BGE Small scored 0.659 on the check set, below live word matching, and the others 0.736 to 0.952.

## Cost, speed, licence and languages

| Model | Neurons per 1,000 stories | US dollars per 1,000 | Time per story | Right translation found | Licence |
| --- | ---: | ---: | ---: | ---: | --- |
| Qwen3 0.6B | about 50 | 0.0005 | 20 ms | 12 of 12 | Apache-2.0 |
| BGE-M3 | about 95 (estimated) | 0.001 | 7 ms | 12 of 12 | MIT |
| BGE Small | about 160 | 0.0018 | 4 ms | 5 of 12 | MIT |
| BGE Base | about 530 | 0.0059 | 6 ms | 6 of 12 | MIT |
| BGE Large | about 1,630 | 0.018 | 6 ms | 9 of 12 | MIT |

- BiasLens takes in about 1,000 new stories a day. Cloudflare gives 10,000 neurons a day free, shared by the whole account, so Qwen3 would use about 0.5% of that.
- Costs are worked out from Cloudflare's listed prices and the tokens used. BGE-M3 did not report tokens, so its figure assumes the same count as the other BGE models.
- The language test asked each model to match 12 headlines translated into French, Spanish, German and Arabic to the original story among 207.

## Limits

- One labeller, two days, mostly English. The check set has few large events, so a difference of two or three points between models means little.
- Limits were tuned separately for each method, except live word matching, which was scored exactly as it runs.
- The mix of half and half was not tuned.
- The best model was picked after seeing both sets, so its scores are likely a little flattering. It has not been tried on live updates.

## When to stop using it

If it goes live, go back to word matching when any of these happens:

- Check F1 falls below 0.9, or more than one unrelated pair is joined.
- It uses more than 1,000 neurons in a day.
- An update is slowed by more than 30 seconds.

To run it again: make the vectors, then `npx tsx scripts/embedding-benchmark.ts <vectors.json>`. The script says what the file must contain.
