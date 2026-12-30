# ADR 0014: No vector database for now (PRJ-6044)

- **Status:** Accepted
- **Date:** 2026-12-30
- **Evidence:** `docs/ops/EMBEDDING_BENCHMARK.md`, ADR 0010, ADR 0011

## Decision

Do not run a vector database. Grouping and search work on words.

ADR 0010 proposes an embedding model for grouping, and needs Humza's approval. Approving it would still not call for a vector database. An update compares new stories with those of the last few days, which is a few thousand vectors. The Worker can compare those in memory and keep them as rows in D1.

| Option | Verdict | Why |
| --- | --- | --- |
| Words only | **Chosen** | Free, live and easy to explain |
| Cloudflare Vectorize | First choice if one is needed | Same supplier, no new secret |
| Neon with pgvector | Second choice | Neon is only awake during updates, so searches would wait for it |
| Qdrant or Pinecone | Not planned | Another supplier and another secret |

## What it would cost

The free plan of Vectorize stores 5 million numbers. Qwen3 Embedding 0.6B makes 1,024 numbers a story, so that is about 4,800 stories, or five days at today's rate. Thirty days is about 30 million numbers. On the paid plan, storing them costs about one cent a month above what is included.

**Cost ceiling:** $0. Anything above that needs Humza's approval.

## Before adding one

All of these must be true:

1. Humza has approved the embedding model.
2. There is a use for it that memory cannot serve: search by meaning over more than about 20,000 stories, or grouping that takes more than 30 seconds of an update.
3. On a labelled set, it finds at least 10 points more of the right stories than word search does, with no more wrong ones.
4. 95% of lookups take under 200 ms.
5. Each vector is stored with its model, version and a hash of the text it was made from, so it can be made again.
