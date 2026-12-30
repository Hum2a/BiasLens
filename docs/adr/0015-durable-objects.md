# ADR 0015: No Durable Objects for now (PRJ-6047)

- **Status:** Accepted
- **Date:** 2026-12-30

## Decision

Do not use Durable Objects. D1 runs one statement at a time, so a single statement that checks and writes is enough to settle who comes first.

## Things that can happen at the same moment

| What | What stops it going wrong | What is left |
| --- | --- | --- |
| Two agents claim the same event | A unique index allows one active claim per event. The second gets `CLAIM_CONFLICT` | Nothing |
| Two updates start together | One statement starts an update only if none is running. The other is skipped. A run that died is given up after 20 minutes | Nothing |
| Two instances fetch the same feed | Only one update runs at a time, and it has one fetcher that spaces out requests to a site | Nothing |
| Readers arrive while an update is saving | Rankings are saved in full, then switched to in one step | Readers may see the old edition for up to two minutes, from a cached copy |
| Two requests add to the usage count | The database adds to the total, so neither overwrites the other | Nothing |
| Many writes arrive as the daily limit is reached | The limit is checked before each write | A few can pass together. The site's limit is half of Cloudflare's, which leaves room |
| One caller goes over a rate limit | Each Worker instance counts callers | A caller spread over several instances can go over |
| The same request is sent twice at once with one idempotency key | For claims, the unique index stops the second | The second gets a conflict, not a copy of the first reply. Feedback sent twice at the same instant could be saved twice |
| An agent sends several claims at once to pass its limit of 10 | Active claims are counted before each new one | It could go one or two over |
| Two admins edit the source list together | Each edit takes the next revision number, which must be unique. The second gets `REGISTRY_VERSION_CONFLICT` and has to reload | Nothing |

## Add one when

- a rate limit must be exact, for example because each call costs money. Try Cloudflare's rate limiting binding first,
- readers need live updates pushed to them, or
- one of the leftovers above causes real harm twice in a month.
