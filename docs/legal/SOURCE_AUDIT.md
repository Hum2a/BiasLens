# Source licensing, ToS and robots audit

- **Tickets:** PRJ-6161, PRJ-5489, PRJ-5490, PRJ-5491, PRJ-5493, PRJ-5494, PRJ-5495
- **Correction, 2026-12-30:** an earlier version said the terms of every enabled source had been checked on 2026-12-28. Most of the recorded links did not open. The links now point at real pages, which were read on 2026-12-30 where a script could load them. RNZ and The Times of India were paused as a result. Whether the remaining outlets need permission is with the owner. Licensed and paywalled sources are covered in [LICENSED_SOURCES.md](LICENSED_SOURCES.md).
- **Audit date:** 2026-12-28 (placeholder/engineering review, not legal advice)
- **Registry:** `data/source-registry.seed.json` (authoritative machine-readable record)

## Onboarding checklist per source (PRJ-5493)

Before a feed can be `enabled: true`, the registry must record:

1. **Publisher identity:** canonical ID, name, homepage, ownership, ownership type, region, language, verticals, trust tier (1–5, 1 = most trusted), attribution text.
2. **Feed endpoint:** kind (`rss`/`atom`/`gdelt`/`guardian`), URL, cadence, priority, query (GDELT/Guardian).
3. **Legal status:** `licenceStatus` one of `open_feed | api_free | api_key_free_tier | licensed | metadata_only | licensed_wire | unknown`; `paywall`; `tosUrl`; `tosCheckedAt`; optional `licenceExpiresAt`; `robotsStatus` (`checked`/`api`/`pending`).
4. **Content rights:** `excerptLimit` (≤280; ≤160 paywall/metadata-only), `imageRights` (`none` default; publisher images not stored/used), attribution text.
5. **Evidence:** recorded fixture + contract test; live smoke result; reviewer initials/agent.
6. **Expiry workflow:** expiring within 14 days raises a registry validation warning; expired enabled feed fails validation and must be disabled immediately (polling stops; stored items flagged for retention review).

## Source audit table

| Publisher (ID) | Ownership type | Status | Licence | Paywall | Excerpt limit | Images | ToS/robots record | Notes / gaps |
| --- | --- | --- | --- | --- | ---: | --- | --- | --- |
| BBC News (`bbc-news`) | public | **Enabled** (8 RSS feeds incl. Scotland, Wales, Northern Ireland, England) | open_feed | no | 280 | none | Terms: owner review open; robots checked | Public RSS; metadata/excerpt only; BBC attribution; no BBC images/logos in memes |
| The Guardian (`the-guardian`) | commercial | **Enabled** (3 RSS + Content API) | open_feed / api_key_free_tier | no | 280 | none | Terms: owner review open; robots checked / API | Guardian attribution required; API key via secret env `GUARDIAN_API_KEY`, skipped if absent; no commercial-use tier |
| GDELT Project (`gdelt`) | nonprofit | **Off** ([ADR 0019](../adr/0019-gdelt.md)) | api_free | no | 280 (title only in practice) | none | Terms checked 2026-12-28; API | Fair-use throttling; 15-min cadence; GDELT tone/themes only enrichment; publisher domain shown if available |
| Al Jazeera English (`al-jazeera-english`) | state-funded | **Enabled** (RSS all.xml) | open_feed | no | 280 | none | Terms: owner review open; robots checked (allows /xml) | Live-verified 2026-12-28 (25 items); metadata-only; no images/logos in memes |
| NPR (`npr`) | nonprofit | **Enabled** (`feeds.npr.org/1001/rss.xml`) | open_feed | no | 280 | none | Terms: owner review open; feed-host robots 404 allow | Live-verified 2026-12-28 (10 items); metadata-only; no NPR images |
| Sky News (`sky-news`) | commercial | **Enabled** (`feeds.skynews.com/feeds/rss/home.xml`) | open_feed | no | 280 | none | Terms: owner review open; robots 200 allows /feed | Live-verified 2026-12-28 (10 items); metadata-only; no Sky images |
| The Independent (`the-independent`) | commercial | **Enabled** (RSS) | open_feed | no | 280 | none | Robots checked 2026-12-28; terms: owner review open | Live-verified 2026-12-28 (100 items); metadata-only; no images |
| Evening Standard (`evening-standard`) | commercial | **Enabled** (RSS) | open_feed | no | 280 | none | Robots checked 2026-12-28; terms: owner review open | Live-verified 2026-12-28 (100 items); metadata-only |
| Metro (`metro`) | commercial | **Paused 2026-12-30** | terms_forbid | no | 280 | none | Robots file read 2026-12-30 | Bans data mining and automated scraping without written permission. Stored stories are hidden |
| Guardian Australia (`the-guardian`) | commercial | **Enabled** (`theguardian.com/au/rss`) | open_feed | no | 280 | none | Robots checked 2026-12-28; terms: owner review open | Live-verified 2026-12-28 (126 items) |
| ABC Australia (`abc-australia`) | public | **Enabled** (RSS) | open_feed | no | 280 | none | Robots checked 2026-12-28; terms: owner review open | Live-verified 2026-12-28 (25 items); no images |
| RNZ (`rnz`) | public | **Paused 2026-12-30** | terms_forbid | no | 280 | none | Feed page read 2026-12-30 | Personal use only; its text may not be posted to a website. Stored stories are hidden |
| Times of India (`times-of-india`) | commercial | **Paused 2026-12-30** | terms_forbid | no | 280 | none | Feed terms read 2026-12-30 | Personal use only; no displaying or aggregating. Stored stories are hidden |
| The Hindu (`the-hindu`) | commercial | **Enabled** (RSS) | open_feed | no | 280 | none | Robots checked 2026-12-28; terms: owner review open | Live-verified 2026-12-28 (60 items) |
| The Indian Express (`indian-express`) | commercial | **Enabled** (RSS) | open_feed | no | 280 | none | Robots checked 2026-12-28; terms: owner review open | Live-verified 2026-12-28 (200 items) |
| WHO (`who`) | international org | **Enabled** (RSS) | open_feed | no | 280 | none | Robots checked 2026-12-28; terms: owner review open | Live-verified 2026-12-28 (83 items); health content source-attributed |
| UN News (`un-news`) | international org | Disabled (robots disallowed) | open_feed | no | 280 | none | robots.txt disallows feed path 2026-12-28 | Live smoke returned robots_disallowed; disabled pending review |
| GOV.UK (`govuk`) | government | **Enabled** | open_feed | no | 280 | none | Terms read 2026-12-30; robots checked | Open Government Licence v3.0. Official announcements, not independent reporting. |
| Office for National Statistics (`ons`) | government | **Enabled** | open_feed | no | 280 | none | Terms read 2026-12-30; robots checked | Open Government Licence v3.0. Release titles only, so few details. |
| NHS England (`nhs-england`) | government | **Enabled** | open_feed | no | 280 | none | Terms read 2026-12-30; robots checked | Open Government Licence v3.0, without logos or photographs. The terms ask for the credit "NHS England RSS feeds". |
| European Commission (`european-commission`) | government | **Enabled** | open_feed | no | 280 | none | Terms read 2026-12-30; robots checked | CC BY 4.0. Credit the Commission and say when text was shortened. |
| European Centre for Disease Prevention and Control (`ecdc`) | government | **Enabled** | open_feed | no | 280 | none | Terms read 2026-12-30; robots checked | CC BY 4.0. Images count as third-party content and are not used. |
| The White House (`white-house`) | government | **Enabled** | open_feed | no | 280 | none | Terms read 2026-12-30; robots checked | Government-made material is not under copyright. Speaks for the administration in office, not a neutral source. |
| US Bureau of Labor Statistics (`bls`) | government | **Enabled** | open_feed | no | 280 | none | Terms read 2026-12-30; robots checked | Public domain, credit asked for. Monthly jobs figures, so long gaps are normal. |
| NASA (`nasa`) | government | **Enabled** | open_feed | no | 280 | none | Terms read 2026-12-30; robots checked | Not generally under copyright in the US. NASA logos and marked images are not used. Memes must not suggest NASA backs them. |
| US Centers for Disease Control and Prevention (`cdc`) | government | **Enabled** | open_feed | no | 280 | none | Terms read 2026-12-30; robots checked | Public domain. Credit CDC and do not suggest it backs the use. |
| US Food and Drug Administration (`fda`) | government | **Enabled** | open_feed | no | 280 | none | Terms read 2026-12-30; robots checked | Public domain unless marked. |
| Met Office (`met-office`) | government | Disabled | open_feed | no | 280 | none | Terms read 2026-12-30; not polled | Its feed page invites reuse, but the robots file blocks bots from the folder the feed is in. Off until the Met Office confirms (PRJ-5583). |
| House of Commons Library (`commons-library`) | government | Disabled | unknown | no | 280 | none | Terms would not load 2026-12-30; not polled | The feed works, but the licence page refused to load (403). Off until someone reads it in a browser. |
| European Parliament (`european-parliament`) | government | Disabled | unknown | no | 280 | none | Terms would not load 2026-12-30; not polled | The feed works, but the legal notice refused to load (403). Off until someone reads it in a browser. |
| Eurostat (`eurostat`) | government | Disabled | open_feed | no | 280 | none | Terms read 2026-12-30; not polled | Reuse is allowed (CC BY 4.0), but this feed lists dataset codes, not news. No news feed was found. |
| Federal Register (`federal-register`) | government | Disabled | unknown | no | 280 | none | Terms would not load 2026-12-30; not polled | The feed works, but the terms page redirected to a page for blocked visitors. Off until someone reads it in a browser. |
| Global Voices (`global-voices`) | nonprofit | **Enabled** | open_feed | no | 280 | none | Terms read 2026-12-30; robots checked | CC BY 3.0. Credit and link. No pictures. |
| Electronic Frontier Foundation (`eff`) | nonprofit | **Enabled** | open_feed | no | 280 | none | Terms read 2026-12-30; robots checked | CC BY for its own writing. A campaign group, so it argues a case. |
| Pew Research Center (`pew-research`) | nonprofit | **Enabled** | open_feed | no | 280 | none | Terms read 2026-12-30; robots checked | Terms allow use of content taken through RSS, with credit and no implied endorsement. |
| US Federal Reserve (`federal-reserve`) | government | **Enabled** | open_feed | no | 280 | none | Terms read 2026-12-30; robots checked | Public domain unless marked. |
| US SEC (`sec`) | government | **Enabled** | open_feed | no | 280 | none | Terms read 2026-12-30; robots checked | Free to copy with credit. No more than 10 requests a second. |
| NOAA (`noaa`) | government | Disabled | unknown | no | 280 | none | Terms read 2026-12-30; not polled | The page has no statement about reuse. Off until one is found. |
| CNN (`cnn`) | commercial | Disabled seed | unknown | no | 160 | none | robots pending | Legacy `rss.cnn.com` stale since Jan 2025; verify current feed |
| NewsAPI.org | aggregator | Disabled seed | unknown | no | 160 | none | API | Free dev tier non-production/24h delayed; no API key stored |
| The New York Times | commercial | Disabled seed | unknown | yes | 160 | none | API | API terms restrict caching/storage; metadata-only if ever enabled |
| Currents API | aggregator | Disabled seed | unknown | no | 160 | none | API | Legacy key exposed in old repo; do not reuse without rotation |
| Mediastack | aggregator | Disabled seed | unknown | no | 160 | none | API | Legacy URL was http://; licence unclear |
| Google News | aggregator | Disabled seed | unknown | no | 160 | none | robots pending | Aggregator terms + redirect resolution needed |
| Financial Times | commercial | Disabled seed | metadata_only | yes | 160 | none | pending | Paywall: metadata-only, no scraping |
| The Economist | commercial | Disabled seed | metadata_only | yes | 160 | none | pending | Paywall: metadata-only, no scraping |
| Reuters | commercial | Disabled seed | licensed_wire | no | 160 | none | API | No written licence; no scraping |
| Associated Press | nonprofit | Disabled seed | licensed_wire | no | 160 | none | API | No written licence; no scraping |

Outlets that were looked at and not added are in [SOURCE_DECISIONS.md](SOURCE_DECISIONS.md).

Additional plan-ticket candidates (PRJ-5529–5560: AP/Reuters/AFP/PA/dpa, UK regional, international, primary sources) remain disabled seeds / future onboarding until checked; none are polled in v1.

## Paywall / metadata-only guardrail (PRJ-5494)

- Paywalled, `metadata_only`, `licensed_wire`, and `unknown` licence feeds are **never enabled** by `validateRegistry`.
- If a paywalled feed is ever enabled with a written licence: excerpt cap is `min(feed.excerptLimit, 160)`; `metadata_only`/`licensed_wire` sources store **no excerpt** (headline, URL, timestamps only). No article-page fetching, no cookie/login bypass, no archive mirrors, no AMP/textise scraping. Code: `packages/core/src/pipeline.ts` (`normalizeArticle`) and `packages/ingestion/src/adapters.ts` (defensive cap).

## Image rights (PRJ-5495)

- Default `imageRights: "none"` for every enabled feed; registry stores no publisher images.
- Meme briefs only allow `original`, `cc0`, `generated` (+ `licensed`/`owned` when the story rights explicitly record them). Publisher thumbnails/OG images are not used without a recorded licence.

## Robots and crawler identity (PRJ-6162)

- UA: `BiasLensBot/1.0 (+https://biaslens.humza.website/bot)` — contact page path `/bot` (see `docs/ops/BOT_CONTACT.md`).
- RSS/Atom fetches check robots.txt per origin (cached 24 h, honours `Disallow/Allow`, `Crawl-delay` as a minimum). `robotsStatus` is `api` for official APIs (terms govern), `checked` for feeds, `pending` blocks enablement.
- Per-host rate limit default 2 s minimum interval; max redirects 3 with SSRF re-validation; timeout 10 s; max body 2 MB; retries with backoff and circuit breaker; 429 `Retry-After` respected.
- If robots.txt is unreachable/5xx, the fetch is conservatively disallowed (fails closed) and health records the reason.

## Live smoke log

- **2026-12-28 (first run):** 7 enabled feeds ok (BBC top/world/tech/sport, Guardian world/uk/politics; 271 raw items → 221 clusters); GDELT 429/timeout from shared egress; Guardian API skipped without key.
- **2026-12-28 (expanded sources):** `npm run smoke:live` — **14 enabled feeds ok** (BBC 8 incl. Scotland/Wales/NI/England, Guardian 3 RSS, Al Jazeera English, NPR, Sky News; **432 raw items → 341 clusters, 287 ranked**); Guardian Content API skipped (no key in env); GDELT timed out after retries from this egress (fixture + contract tests pass). Contract tests now cover all 16 enabled feeds (20 tests).
- **2026-12-28 (wave 3 sources):** `npm run smoke:live` ? **24 enabled feeds ok**, 1223 raw items ? 946 clusters/781 ranked; UN News returned robots_disallowed (disabled); GDELT HTTP 429 from egress; Guardian API skipped without key. Contract tests cover all enabled feeds (31 tests).

## Known gaps / follow-ups

- Re-run `npm run smoke:live` before release and record each feed's status here.
- Guardian commercial-use tier and publisher-specific branding requirements need legal sign-off before any commercial launch.
- Written licence records (reference/date) for wire services are out of scope until Humza approves paid licensing.
- ToS re-check cadence: annual (validation warns if > 365 days).
