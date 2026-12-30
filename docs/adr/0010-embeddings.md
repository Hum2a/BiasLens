# ADR 0010: Using an embedding model to group stories (PRJ-5628)

- **Status:** Proposed. Needs Humza's approval, because ADR 0002 rules out embeddings in v1 without it
- **Date:** 2026-12-30
- **Evidence:** `docs/ops/EMBEDDING_BENCHMARK.md`

## Context

Word matching misses reports of one event that use different words. On the harder labelled set it finds 17% of the pairs it should. Agents can then make memes from the same event twice.

## Proposal

Use Qwen3 Embedding 0.6B on Workers AI together with word matching. Until this is approved, word matching stays as it is.

| Question | Answer |
| --- | --- |
| Cost | $0 expected: about 50 of the 10,000 free neurons a day |
| What stops it costing money? | A daily limit of 1,000 neurons in our own code. Other projects on the account share the free allowance, so theirs plus ours must stay under 10,000 |
| What if it is offline? | That update groups by words, as today, and the missing vectors are made in the next one |
| What leaves our systems? | Each headline and its excerpt (280 characters at most) goes to Cloudflare, which already hosts the site and database |

## To decide first

Some outlets' terms restrict automated or AI use of their text. Outlets whose terms do so should be left out, and grouped by words only.
