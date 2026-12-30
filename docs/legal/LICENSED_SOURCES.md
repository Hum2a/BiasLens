# Licensed, paywalled and keyed sources

- **Tickets:** PRJ-5521 to PRJ-5526, PRJ-5529 to PRJ-5531, PRJ-5538, PRJ-5543 to PRJ-5545
- **Terms read:** 2026-12-30, on each publisher's own site unless the table says otherwise. This is an engineering reading, not legal advice.
- **Registry owner:** Humza. Every source below is in `data/source-registry.seed.json` and is **disabled**.

## Decision

None of these is enabled. Each needs either money, which the project does not spend, or written permission we do not have. We do not fetch a publisher's website as a way round its licence.

| Source | Registry entry | What the terms say | Cost | What would change the answer |
| --- | --- | --- | --- | --- |
| Associated Press | `ap-wire` | The site is for personal, non-commercial use. Content comes through a contract | Quoted by AP sales | A signed licence covering headlines, memes and derived scores |
| Reuters | `reuters-wire` | Content and API access are sold under licence. No public feed is offered | Quoted by Reuters sales | A signed licence |
| AFP | `afp-wire` | Terms page refused our request. API access is reported to need an agreement | Quoted by AFP | A signed licence |
| PA Media | `pa-wire` | No reuse terms found on the site. The newswire is a customer product | Quoted by PA | A signed licence |
| dpa | `dpa-wire` | No terms page found | Quoted by dpa | A signed licence |
| New York Times | `nyt-article-search` | Personal, non-commercial use. Using content to develop software or AI tools needs written consent. The API terms page needs a browser and was not read | API key is free | Written consent |
| NewsAPI.org | `newsapi-everything` | The free plan may not be used in staging or production. Articles arrive 24 hours late | $449 a month | A paid plan. It still grants no rights over the articles themselves |
| Mediastack | `mediastack-news` | The free plan is non-commercial, delayed, 100 calls a month | From $24.99 a month | A paid plan |
| Currents | `currents-search` | The free plan covers basic low-volume commercial use. Building a competing news database is not allowed | Free, 250 requests a day | A new key, and a decision on whether BiasLens counts as a news database |
| CNN | `cnn-rss` | Personal use only, no automated collection | Free | A working feed and written permission. The newest item in the feed is from 22 August 2024 |
| The Telegraph | `telegraph-rss` | Terms page could not be read. Paywalled | Not published | Readable terms that allow reuse, or a licence |
| The Times | `times-web` | Personal use only. Rights reserved against data mining and automated extraction | Not published | A licence |
| Financial Times | `ft-rss` | Current terms page could not be read. Paywalled | Not published | A licence |
| The Economist | `economist-rss` | Terms page could not be read. Paywalled | Not published | A licence |
| Bloomberg | `bloomberg-markets-rss` | Non-commercial use only. No automated access, no redistribution | Not published | A licence |
| The Wall Street Journal | `wsj-world-rss` | Personal use only. The RSS feeds are named in the restriction | Not published | A licence |

Credit line if one is ever licensed: the publisher's name and a link to the original, unless the contract says otherwise. Images are always excluded.

## How the block is enforced

- `terms_forbid` is a licence status for sources whose own terms rule out our use. The registry check rejects an enabled feed that carries it, as it does `licensed_wire`, `metadata_only`, `unknown` and paywalled feeds.
- Stories already stored from an outlet whose only feeds are `terms_forbid` are hidden from every list, search, story page, ranking and meme pick (`apps/api/src/withdrawn-sources.ts`). They are not deleted: they leave with normal retention, or come back if permission is recorded.
- `licenceExpiresAt` stops polling when a licence runs out.

## Checking the links

`npm run sources:terms` opens the terms page of every feed and lists the ones that no longer load. Run it before release. It proves that a page exists, not that anyone has read it: `tosCheckedAt` may only be changed after reading the page.
