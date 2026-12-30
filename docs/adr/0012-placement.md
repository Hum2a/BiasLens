# ADR 0012: Where the site and its data run (PRJ-6049)

- **Status:** Accepted
- **Date:** 2026-12-30

## Decision

Run the Worker near each reader, keep the main database in eastern North America, and read from its copy in western Europe. Do not pin the Worker to one place.

## What was measured

Most requests arrive through Amsterdam: 4,270 of 5,425 since 29 December. The next largest are Virginia with 648 and Oregon with 132. The production database was created in eastern North America, so each query from Europe took about 93 ms, and a request made up to 9 of them in a row.

Median times from the UK, in milliseconds:

| Request | Before | Worker beside the database | Read copies | Database in Europe |
| --- | ---: | ---: | ---: | ---: |
| MCP `rank_stories` | 1,015 | 368 | **306** | 102 |
| Search, not cached | 638 | 1,137 | **479** | 72 |
| MCP tool list | 357 | 208 | **76** | 70 |
| Sources, not cached | 248 | 194 | **81** | 57 |
| Feed, cached copy | 61 | 492 | 69 | 29 |
| Health | 45 | 252 | 45 | 27 |

- The third column is live now. It also writes usage and audit records after the reply is sent, which saved MCP requests about 270 ms.
- The last column is the staging site. It has little data, so its search and ranking times are lower than production's would be.
- Each figure is the middle of a small set of requests from one place in the UK. Readers elsewhere were not measured.

## Options

| Option | Verdict | Why |
| --- | --- | --- |
| Read copies of the database | **Chosen** | Free, no data to move, and every kind of request got faster or stayed the same |
| Pin the Worker beside the database | Tried and removed | Cached replies crossed the Atlantic, so the feed took eight times as long |
| Smart Placement | Not used | It moves the Worker too, so it has the same problem |
| Move the main database to Europe | Not now | Gains less than a tenth of a second on most requests, and means moving live data |

## How fresh the data is

- Public reads can be a moment behind the main database.
- Requests with a key first ask the main database, then use a copy at least that new. An agent always sees its own last action.
- Every write goes to the main database, which decides who holds a claim.

## Where the data is

| Data | Place |
| --- | --- |
| Main database (D1) | Eastern North America, with read copies in Europe, North America, Asia and Oceania |
| Original feed files and backups (R2) | Eastern North America |
| Working database for updates (Neon) | London |
| Search index (D1) | Western Europe |
| Cached replies | The Cloudflare location nearest the reader |

**What we assume about the law:** the data is public news plus a few operational records, such as agent names and hashed keys. BiasLens has no reader accounts and does not store IP addresses in its database. Nothing we hold is known to have to stay in the UK or EU, and Cloudflare's data processing agreement covers transfers. This is our reading, not legal advice, and the data protection assessment (PRJ-6176) still needs sign-off.

**What must not go into these databases:** reader accounts, email addresses or anything else that identifies a reader. Adding any of those needs a database limited to the EU first. That can only be chosen when a database is created.

## Look at this again if

- readers get accounts or saved stories,
- more than half of requests come from outside Europe for a month,
- public pages are seen more than a minute behind the main database, or
- Cloudflare starts charging for read copies.

## Undoing it

Revert the change to `apps/api/src/index.ts`. Turning off `read_replication` on the database also works, but Cloudflare says that can take a day.
