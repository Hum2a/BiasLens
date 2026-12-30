# Pipeline drill report

- **Result:** PASS
- **Where:** staging, https://biaslens-staging.humzab.workers.dev
- **When:** 2026-12-30T03:16:29.297Z, took 10 seconds
- **How:** `npm run pipeline:drill -- --env staging` (`apps/api/src/pipeline-drill.ts`)

Two made-up outlets report the same event, a third is down and a fourth sends XML that is not allowed. The stories are then read back through the deployed site's API. A second update is broken while it is being written, and a third checks that its stories still arrive.

| Stage | Result | Detail |
| --- | --- | --- |
| fetch | pass | 2 feeds read, 2 failed (one down, one sending XML that is not allowed) |
| parse | pass | 4 items |
| normalise and dedupe | pass | 2 stories left after removing tracking-link repeats |
| publish | pass | run ok, 2 stories written |
| cluster | pass | 1 group covering 2 outlets |
| score | pass | {"bias":0,"biasConfidence":0.2,"virality":59,"memeability":9,"freshness":99,"risk":0,"rubricVersion":"scores-v1"} |
| rank | pass | new ranking rank_o6ez25m5m1d7ewdm, drill story at rank 6 |
| failed publish changes nothing | pass | run error: D1_ERROR: no such table: drill_missing_table: SQLITE_ERROR; ranking rank_uejlsgkjjngyzonp |
| next run recovers the stories | pass | 2 stories written |

Everything the drill added was removed afterwards.
