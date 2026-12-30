# ADR 0009: How stories are scored, and what happens when scoring fails (PRJ-6080)

- **Status:** Accepted
- **Date:** 2026-12-30
- **Drill:** the scoring steps of `npm run pipeline:drill -- --env staging`, report in `docs/ops/PIPELINE_DRILL_REPORT.md`

## Context

Every story needs lean, risk, meme and freshness scores before it can be ranked. AI scoring costs money for each headline, gives different answers to the same words, and can be offline. We have a $0 budget.

## Decision

Word lists and outlet estimates score every story, inside the update. No AI model is used.

| Question | Answer |
| --- | --- |
| When are stories scored? | In each of the three daily updates, for new and changed stories. Freshness, risk, buzz and meme potential are worked out again whenever a ranking is made, because they change with time |
| What is reused? | A story that its feed repeats unchanged keeps its stored scores. Outlets running the same headline share one result for the words. The outlet's own lean estimate is added on top |
| What is versioned? | Each story stores its `rubricVersion`, an `inputsHash` and `computedAt` |
| What happens when the rubric changes? | Up to 200 stored stories are scored again per update, so a change spreads over a few updates and stays within the write limit. Until then they are flagged `older_rubric` |
| What if scoring fails? | The story keeps its last scores and is flagged `scorer_failed`. A story that was never scored gets a risk of 60 and no meme potential, so it can be listed but is not offered for memes. The next update that receives any story scores them again |
| Who can see the flag? | `staleScores` on each ranked item in the API and MCP, a sentence in the explanation, and a `scoring_failed` alert for admins |

## Adding a model later

`runPipeline` takes a `scorer`, a function from a story to a score object. A model would go behind it, for the main story of each group only, with results saved by `inputsHash`. Before that:

1. Humza approves a cost estimate.
2. It beats the word lists on the labelled headlines (PRJ-5812).
3. It runs in shadow first (`docs/ops/MODEL_ROLLOUT.md`).

A model answers over the network, so its results would be fetched before grouping and passed to the scorer.

## What a model would need (PRJ-6144)

Measured on 300 headlines (`docs/ops/SENTIMENT_BENCHMARK.md`): Mistral Small on Workers AI uses about 1 neuron and 85 ms a headline, sending 20 at a time.

| Question | Answer |
| --- | --- |
| How many fit in the free allowance? | At most 10,000 a day for the whole account, and embeddings (ADR 0010) would use up to 1,000 of it. An update brings about 360 new stories, so 1,100 a day |
| How long would it take? | About 30 seconds for 360 stories, against 86 seconds for a whole update today |
| What goes first? | The main story of each group with the most outlets, then the newest. The rest keep word-list scores |
| What if the provider fails, is slow or the allowance is used up? | The word lists score the story, as they do now. The staging drill stops the scorer in the middle of an update: stories are still published, ranked and flagged, and the next update clears the flag |
| How much worse is the fallback? | On tone, 0.605 against 0.772 (macro-F1, 150 headlines). On lean and meme potential see `docs/ops/CALIBRATION_REPORT.md` |

No queue or batching code exists for this, because no model is in use.

## Cost

- $0 per story.
- Scoring 2,107 real stories takes 1.4 seconds on a PC, and 0.3 seconds when the words were seen before.

## Consequences

- Word lists miss tone and irony. Confidence values say so, and quoted words are not counted against the outlet.
- A story that leaves the feeds keeps an old rubric once it is over 72 hours old, because only recent groups are scored again.
