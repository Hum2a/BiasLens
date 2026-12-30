# The live window

The site and API load only the last 3 days of stories. Older stories are kept for 30 days and are read when something asks for them. The setting is `LIVE_WINDOW_DAYS` in `apps/api/src/d1.ts`.

## Why

A Worker has 128 MB of memory. On 30 December 2026, after two days of updates, the stories and groups took 27 MB as raw text. About 900 stories arrive a day. With every kept story loaded, the site would have run out of memory in roughly a week, and one load would have read about 80,000 database rows. The free tier allows 5,000,000 rows a day.

| | 3 days | 30 days |
| --- | ---: | ---: |
| Stories (estimate) | 2,700 | 27,000 |
| Raw text in memory (estimate) | 35 MB | 350 MB |

## What uses what

| Reads | Used by |
| --- | --- |
| Last 3 days | Feed, rankings, picks, search, trends, review inbox, related stories, coverage reports |
| By id, any age | Story and group pages, saved stories, merge, split and undo, repeat-topic rules, weekly digest |
| One outlet, any age | Outlet profile, headline style, headline variants, feed changes |
| Every story, ids and dates only | Retention plan |
| Search index, any age | Searches with no recent match or with `older=true`, and related stories |

The three days count back from the newest story, not from now. If updates stop, the site keeps showing the last news it has.

## What readers and agents notice

- Search looks at the last 3 days first. If nothing matches, or the request has `older=true`, it searches everything kept. `searchedDays` in the reply says which.
- Trends compare at most 3 days, however large a window is asked for.
- Links to older stories still work.

## When to revisit

- If stories a day double, cut the window or store less for each story.
- **Storage:** the database was 38.5 MB for 2,107 stories. At that size, 30 days would come close to the free limit of 500 MB for each database. Check it by mid-January 2027.
