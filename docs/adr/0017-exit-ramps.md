# ADR 0017: When to move off each part of the hosting (PRJ-6145, PRJ-6143)

- **Status:** Accepted
- **Date:** 2026-12-30
- **Evidence:** `docs/ops/CAPACITY_REPORT.md`

## Decision

Stay on Cloudflare, and move one part at a time only when its trigger below is met. Try the free step first. Anything that costs money needs Humza's approval.

## Triggers

| Part | Trigger | Free step first | Where it would go |
| --- | --- | --- | --- |
| Daily writes | Two days in a week over 80% of the budget | Turn off quiet or repetitive feeds; raise our own budget if the account is on the paid plan | Paid use of D1, then Neon |
| Memory for recent stories | Recent stories pass 60 MB as raw text, or a Worker runs out of memory | Load 2 days, or fewer fields, instead of 3 days | An always-on server that keeps stories loaded |
| Database size | 4 GB | Keep stories for fewer days | One database a month, or Neon |
| Search | 95% of searches take over 2 s with 10 at once | Search the index first and load only the stories it finds | A dedicated search server |
| Search by meaning | ADR 0010 is approved and ADR 0014's five conditions are met | Compare vectors in memory | Vectorize, then Neon with pgvector |
| Reads far from Europe or North America | 20% of requests come from elsewhere and their middle time passes 1 s | Cache longer | More D1 read copies, which are already on |
| Updates | An update takes over 10 minutes. The limit is 15 | Read fewer feeds each time, more often | Cloudflare Queues, one feed per message |

## The nearest limit, and what to do next

At about 100 feeds, writes and memory both run out. The next step is to load only the fields that lists need, instead of whole stories. It costs nothing but work. **Do it before going past 60 feeds.**

## How each move would go

- **To Neon (Postgres).** The working store is already there, so stories, groups and links have tables. Point reads at it, compare answers with D1 for a week, then switch. Keep D1 for a week in case it has to be undone. Neon would then be awake all day, which costs money.
- **To an always-on server.** The API already runs on Node for local work (`apps/api/src/node.ts`). Package that, give it the SQLite export, and send a share of requests to it before all of them.
- **To a dedicated search server.** Fill it from the nightly backup, send each search to both, compare the first ten results, then switch. The FTS5 index stays as the fallback.
- **More databases.** Split by month. Stories older than the live window are only read by id or through search, so few queries change.

None of these has been rehearsed on production data. Rehearse one before relying on it.

## Look at this again

When feeds pass 60, or after any trigger is met.
