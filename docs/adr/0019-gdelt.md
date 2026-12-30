# ADR 0019 - GDELT is off, and its data files are not read (PRJ-5517, PRJ-5518)

- **Status:** Accepted. It changes the GDELT part of [ADR 0007](0007-news-provider-adapters.md).
- **Date:** 2026-12-30

## Decision

The GDELT search feed is off. We do not split its queries, backfill from it, or read its GKG and mentions files. The reader for its search results stays in the code, with its tests.

## Why

**It is a way round other outlets' refusals.** GDELT lists headlines from any website. Some of those outlets do not allow us to read or store their headlines ([list](../legal/SOURCE_DECISIONS.md)). GDELT allowing reuse of its data does not give us rights the outlets kept. Every such story would also be shown as coming from "GDELT Project", with no lean, no owner and no way to tell two outlets apart when counting independent reports.

**The search service rarely answers.** In production it timed out ten times out of ten and was switched off automatically on 29 December. By hand on 30 December, one request in six worked, and took 28 seconds. The others were refused for "one request every 5 seconds", although they were 25 seconds or more apart. Splitting one query into several would send more requests to a service that refuses the first.

**The files cost a lot and add little.** Measured on every file for six hours (29 December, 18:00 to 24:00 UTC):

| | |
| --- | --- |
| Size | 24 files, 122 MB zipped, 384 MB unzipped |
| Articles listed | 29,244 |
| Our stories among them | 59 of the 2,107 we held on 30 December |
| Outlets of ours with none | NPR, Sky News, The Indian Express |

That is about 490 MB a day. One update would have to work through 32 files and about 160 MB. The themes were too rough to help: a story about fake charity websites was tagged with wolves and sheep. We already work out topics, names and tone from the headline.

## Terms

GDELT allows any use, with a citation and a link to its site. We read that in a search result quoting its about page. The page itself now redirects to one with no terms, so the terms need checking again before any use.

## What would change this

All of these: the search service answers at least 95% of requests for a week, its terms can be read, and results are limited to outlets already in our registry, stored under the outlet's own name. Then a request every 5 seconds or slower, one outlet group at a time, with the 429 message treated as "stop for this update".
