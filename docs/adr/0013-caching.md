# ADR 0013: Where copies are kept (PRJ-6043)

- **Status:** Accepted
- **Date:** 2026-12-30

## Decision

Cloudflare's edge cache holds replies. D1 holds ready-made rankings. Workers KV and Redis are not used.

| Option | Verdict | Why |
| --- | --- | --- |
| Edge cache and rankings saved in D1 | **Chosen** | Free, already live, and a new edition replaces old rows at once |
| Workers KV | Not used | A change can take a minute or more to reach everywhere, and the free plan allows 1,000 writes a day |
| Upstash Redis | Not used | Another supplier and another secret, for nothing the first option lacks |

If KV is added later, it may hold settings or pointers. It must never hold stories, sign-ins, claims or counters.

## What is kept where

| Data | Kept in | For how long | How it is replaced |
| --- | --- | --- | --- |
| Public replies (feed, stories, search) | Edge cache | Up to 60 s, then up to 60 s more while a new one is made | Time |
| Public replies when the database is down | Edge cache | Up to a day, marked `last-edition` | The next good reply |
| Story and group rows | Edge cache and Worker memory | Until something changes | The `read_version` setting changes with every edit |
| Rankings for each preset | D1 | Until the next update | Each update saves a new set and switches to it in one step |
| Source list | Worker memory | Up to 60 s for readers. Updates always read the latest | Admin edits |
| Claims, keys, usage limits, emergency stops | Not cached | None | Read from D1 for each request |
| Replies to requests with a key | Not cached | None | Marked `private, no-store` |
| Pages, scripts and pictures | Cloudflare's static files | Until the next deploy | File names change |

Public reads come from the nearest copy of the database, which can be a moment behind. ADR 0012 covers that.

## Measuring it

Every reply that can be cached has an `X-BiasLens-Cache` header:

| Value | Meaning |
| --- | --- |
| `hit` | Served from a copy |
| `miss` | Made for this request, and a copy was kept |
| `last-edition` | An old copy, because the site could not make a new one |

- **Hit rate** is hits divided by hits and misses. No header means the reply cannot be cached, so leave it out.
- **Any `last-edition` reply** means the database or the Worker is failing.

## Tests

`apps/api/test/edge-cache.test.ts` covers a slightly old reply being served while one new one is made, waiting for a new reply once it is too old, rows reloading after a change, the last edition when the database is down, and private replies never being kept.

## Look at this again if

- the hit rate for the feed stays under 50% on a busy day, or
- a setting must reach every location faster than D1 can deliver it.
