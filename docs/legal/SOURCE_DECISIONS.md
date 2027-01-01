# Which outlets we may read (30 December 2026)

BiasLens reads an outlet only when its own terms clearly allow what we do: a program fetches the feed, we keep the headline, the link and up to 280 characters, we score the wording, and others can get the list through an API.

Each page below was opened and read on 30 December 2026. Nothing here is from memory, and it is not legal advice. **When a page would not load, the answer is no** until someone reads it.

## Added

| Outlet | Why |
| --- | --- |
| Global Voices | Creative Commons CC BY 3.0 |
| Electronic Frontier Foundation | CC BY for its own writing |
| Pew Research Center | Terms allow content taken through RSS, with credit |
| US Federal Reserve | Public domain unless marked |
| US Securities and Exchange Commission | Free to copy with credit |

## Allowed, but not added

| Outlet | Why not |
| --- | --- |
| arXiv | Titles and abstracts are CC0, but one subject posts about 360 papers a day. That would bury the news. |
| US National Weather Service | Public domain, but each alert links only to raw data, not a page a person can read. About 290 serious alerts are active at once. |
| Wikinews | CC BY 4.0, but the feed address we tried no longer works |

## Looked at on 1 January 2027, not added

| Outlet | Why not |
| --- | --- |
| US Congress (congress.gov) | Its robots file turns away a long list of AI crawlers by name. Our bot is not on the list, but we score stories for AI agents, so we stay out unless someone at Congress says otherwise. |

## Ruled out by their terms

These are in `packages/shared/src/termsRefusals.ts`. Turning one on fails the registry check, and anyone who suggests one is told the reason. Remove an outlet from that file only with written permission or after reading changed terms.

| Outlet | What the terms rule out |
| --- | --- |
| TechCrunch | The feed is for display in a personal reader only; no automated process |
| PC Gamer (Future) | Text or data mining and scraping |
| Xbox Wire (Microsoft) | Anything but personal, non-commercial use; no copying or distribution |
| NBC News | Scraping, data mining and gathering content together |
| CBS News (Paramount) | Storing any part in a database |
| France 24 (France Médias Monde) | Collecting, storing or reusing; text and data mining rights reserved |
| Euronews | Anything but personal use; no building a database |
| The Irish Times | Scraping, summarising by machine or gathering content without a licence |
| South China Morning Post | Any automated system |
| MyAnimeList | Robots, scrapers and data mining |
| PolitiFact | Building a database with the content |
| Full Fact | All rights reserved; needs a licence |
| EurekAlert! | Anything but personal use; no gathering content together |
| The Intercept | Anything but personal use; no harvesting or storing |
| ABC News (US) | Robots, scripts, scraping and building a database |
| Premier League | Anything but personal use; no database; links to the home page only |
| UEFA | Automated tools and building a database |
| Scientific American | Crawlers; all text and data mining rights reserved |
| Nintendo | Robots, crawlers and scrapers |
| Microsoft | Anything but personal, non-commercial use; no copying or distribution |
| Apple | Robots, page-scraping and deep links |
| OpenAI | Extracting data by program |
| NOS | Bots collecting data without permission |
| MyJoyOnline | Anything but personal use; no redistribution |
| Brookings Institution | Anything but personal use; data mining and robots |

## Not clear enough

Ask first. Off until there is an answer.

| Outlet | What is missing |
| --- | --- |
| Met Office warnings | Its feed page invites reuse with credit and a direct link, but its robots file blocks bots from the folder the feed is in. Ask them. |
| FactCheck.org | Free to reprint with credit, a link and notice to them. Someone has to send the notice. |
| ESPN | The feed may be shown with a link, but not changed, and Disney's terms bar heavy automated use |
| Anime News Network | Offers feeds to news readers and allows quoting an excerpt, but asks republishers to rewrite in their own words |
| Phys.org | The feed page allows commercial use; the site terms allow only personal use and no machine learning |
| Steam | Bans bots on its service; does not say if news pages count |
| Hacker News | The API is open; nothing is said about reusing titles |
| PBS NewsHour | Bars commercial use; says nothing about feeds |
| The Conversation, ProPublica, Common Dreams | Creative Commons, but no automatic or wholesale republishing. Headlines and short extracts are not mentioned. |
| VOA | Its own work is public domain, but agency stories in the same feed are not |
| Agência Brasil | Free for news media with credit; unclear if we count |
| openDemocracy | Asks regular republishers to get in touch |
| Democracy Now!, Carbon Brief, Kyiv Independent, Ukrinform, CNBC | No clear statement on this use |
| Bank of England | Personal or internal use only, unless it gives permission |
| FIFA | One clause allows showing its content on a non-commercial site with credit and a link; another limits use to its own site |
| VnExpress | Its feeds are free for individuals and non-profits with credit. Nothing on passing them on. |
| SVT, PlayStation | No terms found that cover the news pages |
| The Texas Tribune | Whole articles may be republished with credit and links. Nothing on headlines, extracts or passing them on. |
| GDACS | Its terms say nothing about reuse. They point to a European Commission notice that was not read. |
| Kraken status page | No terms of its own; the company's global terms were not read |
| Google blog | Its terms do not say whether posts may be reused |

## Could not be read

Off until a person reads the terms in a browser.

- **The page refused or did not load:** DW, RTÉ, Le Monde, CBC, Straits Times, Bangkok Post, Condé Nast (Ars Technica, Wired), Vox Media (The Verge, Polygon), Penske (Variety, Hollywood Reporter, Deadline), IGN and Eurogamer, Kotaku, Crunchyroll, AniList, Snopes, The New Humanitarian, PLOS, Nature, USGS, ICIJ, IFS, Institute for Government, YouGov, Ipsos, Sky Sports, Irish Independent, El País, Der Spiegel, ReliefWeb, Chatham House, RUSI, Cato Institute, Resolution Foundation, Copernicus, Coinbase, Reach, National World, Newsquest, The Bristol Cable, The Bureau of Investigative Journalism, States Newsroom, TheSportsDB, Corriere della Sera, Globe and Mail, Toronto Star, Folha, Clarín, Nation Africa, GhanaWeb, Japan Times, CNA, Jakarta Post, MarketWatch, Billboard, New Scientist, Science, bioRxiv, Formula 1, the Olympics.
- **We could not find the terms page:** Daily Maverick, News24, Premium Times, Korea Herald, Taipei Times, Dawn, Daily Star, Ada Derana, Arab News, Jerusalem Post, Haaretz, Gulf News, London Stock Exchange, Official Charts.

## Robots files

Every enabled feed was checked against its site's robots file on 30 December 2026. All are allowed. GDELT did not answer and is now off ([ADR 0019](../adr/0019-gdelt.md)). The reader also checks before each fetch and skips a feed that is blocked.

## State media

RT, TASS, Xinhua, CGTN and Global Times are **off**. None of their terms have been read. If one is ever added:

- its owner is recorded as `state_media`, which lowers its reliability score,
- the label is shown wherever the outlet is named, including in answers to other programs,
- it never counts as independent confirmation of its own government's account,
- sanctions are checked first, because some countries ban RT and other Russian state outlets from being carried at all.
