# ADR 0011: Search engine (PRJ-6046, PRJ-6091)

- **Status:** Accepted
- **Date:** 2026-12-30

## Decision

Search recent stories in memory, and older ones with SQLite full-text search (FTS5) in its own D1 database, `biaslens-search`.

| Option | Verdict |
| --- | --- |
| **FTS5 in D1** | Chosen. Free, already on the platform, and fast enough |
| Meilisearch or Typesense | Needs a server that is always on, which costs money and has to be looked after |
| Algolia | Another company would hold the data, and its free plan has limits |
| FTS5 with vectors | Needs embeddings, which wait on ADR 0010 |

It has its own database because D1 cannot export a database that contains a full-text table, and our nightly backup is an export.

## How it works

1. The site searches the last 3 days in memory (`docs/ops/LIVE_WINDOW.md`). This is where ranking, filters, typing corrections and counts happen. It checks the text of each group first and unpacks the scores of those that match, because unpacking all of them took most of a search.
2. If nothing recent matches, or the request has `older=true`, the index finds the 300 newest older stories that match. They then go through the same steps.
3. Each update compares the index with the stored stories and adds, changes or removes what differs, up to 1,500 stories a run.

**What is indexed:** headline, excerpt (280 characters at most), outlet and topics. Article text is never stored, so it cannot be indexed.

## Rebuilding

Delete the tables, and the next updates build them again. With 27,000 stories that takes 18 updates, or 6 days. Search still covers the last 3 days meanwhile.

```
npx wrangler d1 execute biaslens-search --remote --command "DROP TABLE docs_v1; DROP TABLE text_v1"
```

To change the fields or how words are split, raise `SEARCH_INDEX_VERSION`. The new version is built beside the old one, whose tables can then be dropped. Progress is in `usage_runs.detail_json`, under `searchIndex`: `indexed` should equal `stories`.

## Measured

`npm run bench:search` on made-up headlines, on local SQLite. The target is 95% of searches within 100 ms.

| Stories | Half within | 95% within | Size |
| ---: | ---: | ---: | ---: |
| 27,000 (30 days) | 0.9 ms | 2.1 ms | 13 MB |
| 100,000 | 2.2 ms | 8.6 ms | 47 MB |

Adding a story on the live site costs about 9 row writes: the first 3,000 took 22,000. At 900 new stories a day that is about 8,000 of the 100,000 free writes. Comparing the index with 27,000 stories, three times a day, reads about 160,000 of the 5,000,000 free rows.

## Limits

- Typing mistakes are only corrected from the last 3 days of headlines.
- A search with more than 300 older matches shows the newest 300.

## When to look again

- 95% of searches take longer than 100 ms in D1.
- More than 100,000 stories are kept.
- The searches in `packages/core/test/search-match.test.ts` stop giving the expected results, or people report misses that need meaning and not words.
