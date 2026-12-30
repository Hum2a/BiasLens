# ADR 0016: Hosting cost compared with the alternatives (PRJ-6104)

- **Status:** Accepted
- **Date:** 2026-12-30. All prices were read that day and exclude tax

## Decision

Stay on Cloudflare. It costs the least once people use the site, charges nothing for traffic sent out, and needs the least upkeep.

## Cost for 12 months

| Option | Small (about today) | Medium | Large |
| --- | ---: | ---: | ---: |
| **Cloudflare (Workers Paid)** | **$60** | **$60** | **$172** |
| Own server at Hetzner | €66 | €66 | €132 |
| Fly.io | $52 | $131 | $489 |
| Vercel with Neon | $234 | $481 | $1,202 |
| Firebase | $103 | $1,248 | $12,793 |

The Workers Paid plan covers the whole account, so other projects on it share the $60.

What each size means, per month:

| | Small | Medium | Large |
| --- | ---: | ---: | ---: |
| Requests | 150,000 | 1.5 million | 15 million |
| Computing time | 1.25 h | 8.3 h | 83 h |
| Database rows read | 30 million | 300 million | 3 billion |
| Database rows written | 450,000 | 1.8 million | 15 million |
| Database size | 0.5 GB | 2 GB | 8 GB |
| Files kept | 1 GB | 5 GB | 20 GB |
| Data sent out | 10 GB | 100 GB | 1 TB |

## How each was worked out

- **Cloudflare:** $5 a month. Large adds $1.50 for requests, $5.40 for computing, $2.25 for database size and $0.19 for files.
- **Hetzner:** one CPX02 server at €5.49 a month, two for Large. Its page showed this server as unavailable on the day. Backups are not included.
- **Fly.io:** one, two or four 512 MB machines with 3, 10 or 40 GB of disk, plus data sent out. It gives $5 of use a month free on personal accounts, which would cover Small. Larger machines may be needed for Large, and were not priced.
- **Vercel with Neon:** Vercel Hobby for Small and Pro ($20 a month) for the others. Most of the rest is Neon, because steady visits keep the database awake all day. Vercel's charge for memory is left out, so the real cost is higher.
- **Firebase:** it charges for every document read. Rows read in D1 are counted as documents here. A redesign that reads less would cost less.

## The other things to compare

| | Cloudflare | Hetzner | Fly.io | Vercel with Neon | Firebase |
| --- | --- | --- | --- | --- | --- |
| Queues | 1 million operations a month included. Not used | Run your own | Run your own | Not priced | Not priced |
| Scheduled updates | Included | Included (cron) | Run your own | Hobby: once a day for each job, so three jobs are needed | Not priced |
| AI | 10,000 neurons a day free. No paid AI is used | Same, over the internet | Same | Same | Same |
| Logs and monitoring | Basic logs included | Run your own | Not priced | Not priced | Not priced |
| Upkeep, our estimate | 1 hour a month | 4 to 6 hours | 3 to 4 hours | 1 to 2 hours | 2 hours |
| Moving there from here | None | Medium: repackage as a Node server | Medium: same | Medium: move D1 to Postgres | Large: rewrite how all data is stored |

Moving away from Cloudflare later is a medium job. The database is SQLite and can be exported, the site runs on standard web code, and files use the S3 format. The full-text search index has to be rebuilt.

## When Cloudflare would cost more

| What | Included in the paid plan each month | After that |
| --- | --- | --- |
| Requests | 10 million | $0.30 a million |
| Computing time | 30 million ms | $0.02 a million ms |
| D1 rows read | 25 billion | $0.001 a million |
| D1 rows written | 50 million | $1 a million |
| D1 size | 5 GB. One database can hold 10 GB | $0.75 a GB |
| R2 files | 10 GB | $0.015 a GB, rising to $0.0185 in 2027 |
| Workers AI | 10,000 neurons a day | $0.011 for each 1,000 |

The free plan would not do. It allows 10 ms of computing for each request, and an update uses 6.6 seconds. It also limits each database to 500 MB.

**Nothing here approves spending.** Any new paid plan or use above what is included needs Humza's approval first. The site's own limits stop writes long before D1 would charge.

## Look at this again if

- a month's bill goes over $10,
- the database passes 4 GB, or
- Cloudflare changes the price of Workers or D1.

## Sources

[Workers](https://developers.cloudflare.com/workers/platform/pricing/), [D1](https://developers.cloudflare.com/d1/platform/pricing/), [R2](https://developers.cloudflare.com/r2/pricing/), [Queues](https://developers.cloudflare.com/queues/platform/pricing/), [Vercel](https://vercel.com/pricing), [Vercel schedules](https://vercel.com/docs/cron-jobs/usage-and-pricing), [Neon](https://neon.com/pricing), [Firebase](https://firebase.google.com/pricing), [Firestore](https://cloud.google.com/firestore/pricing), [Fly.io](https://docs.fly.io/about/pricing), [Hetzner](https://www.hetzner.com/cloud/regular-performance/)
