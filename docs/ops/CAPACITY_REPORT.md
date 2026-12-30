# Capacity report (PRJ-6145, PRJ-6143)

Measured on the live site on 30 December 2026, with 38 feeds on and 2,107 recent stories. What to do at each limit is in [ADR 0017](../adr/0017-exit-ramps.md).

## What runs out first

**If more people use the site:** search slows down first, then meme picks. Nothing failed at 50 requests at once.

**If more feeds are added:** at about 100 feeds, both the daily write budget and the Worker's memory run out. This is the nearer limit, because each new feed adds stories all day.

## More readers

`scripts/capacity-probe.ts` sent 50 requests per step from one computer in the UK, 1,000 in all. None failed.

| Request | 95% within, 1 at once | 95% within, 25 at once | 95% within, 50 at once | Most answered per second |
| --- | ---: | ---: | ---: | ---: |
| Feed, from the cache | 86 ms | 698 ms | 708 ms | 69 |
| MCP `rank_stories` | 681 ms | 870 ms | 1,359 ms | 37 |
| Feed, worked out fresh | 887 ms | 1,055 ms | 1,617 ms | 28 |
| MCP `pick_for_meme` | 1,316 ms | 1,513 ms | 2,026 ms | 24 |
| Search, worked out fresh | 1,410 ms | 1,547 ms | 3,348 ms | 17 |

```mermaid
xychart-beta
    title "Slowest 5% of requests start at (ms), by requests at once"
    x-axis ["1", "10", "25", "50"]
    y-axis "ms" 0 --> 3500
    line "Search" [1410, 1653, 1547, 3348]
    line "Meme pick" [1316, 1296, 1513, 2026]
    line "Feed, fresh" [887, 881, 1055, 1617]
    line "Rank" [681, 719, 870, 1359]
    line "Feed, cached" [86, 331, 698, 708]
```

From top to bottom at 50 at once: search, meme pick, fresh feed, rank, cached feed.

A fresh answer used about 100 ms of computing at the middle of the range. The $5 plan includes 30 million ms a month, which is about 300,000 fresh answers. Cached answers use almost none.

### Two problems found and fixed

| | Before | After |
| --- | ---: | ---: |
| Database rows written by the test | 1,200 for 500 requests | 27 for 1,000 requests |
| Searches answered per second, 25 at once | 7 | 17 |
| 95% of searches within, 25 at once | 4,144 ms | 1,547 ms |

The first was serious. Every MCP call without a key could write six rows, so about 8,000 calls would have used the day's budget of 50,000 rows and stopped updates.

## More feeds

Worked out from the live figures: about 24 new stories per feed each day, 21 rows written per new story, 21 KB stored per story, and 13 KB of memory for each story of the last 3 days.

| Feeds | New stories a day | Rows written a day | Memory for 3 days | Stored after 30 days |
| ---: | ---: | ---: | ---: | ---: |
| 38 (today) | 900 | 19,000 | 35 MB | 0.6 GB |
| 100 | 2,400 | **50,000** | **94 MB** | 1.5 GB |
| 1,000 | 24,000 | 500,000 | 940 MB | **15 GB** |
| 10,000 | 240,000 | 5 million | 9 GB | 150 GB |

Limits: 50,000 rows a day (our own budget), 128 MB of memory for each Worker, and 10 GB for each database.

At 10,000 feeds, writing alone would cost about $100 a month above the plan. That is an estimate, and no such spending is approved.

### Are feeds read fairly?

An update reads at most 50 feeds, three times a day. The real scheduler was simulated with priorities from 1 to 5 (`scheduler-scale.test.ts`).

| Feeds | Read per update | Never read, before | Never read, now | Longest wait now |
| ---: | ---: | ---: | ---: | ---: |
| 100 | 50 | 50 | 0 | 4 days |
| 1,000 | 50 | 800 | 0 | 9 days |
| 10,000 | 1,000 | 8,000 | 0 | 5 days |

Nine days is too long for news. With more than about 100 feeds, raise the number read per update as well.

## Limits of this report

- All requests came from one computer and one place. Its own connection may have held back the cached figures. More places would use more Workers, so the real ceiling is probably higher.
- Each step was 50 requests, so the 95% figure rests on two or three of them.
- The table for more feeds is worked out, not tested. New feeds may be quieter or busier than today's.
- The earlier overload drill is in [LOAD_TEST_REPORT.md](LOAD_TEST_REPORT.md).

## Running it again

```
npx tsx scripts/capacity-probe.ts --base https://biaslens.humza.website --steps 1,10,25,50 --each 50 --max 1000
```

It only reads. Run it after a change to search, ranking or picks, and when the number of feeds passes 60.
