# ADR 0018 - No reader accounts; choices stay in the browser (PRJ-6057)

- **Status:** Accepted. It keeps the "no human accounts" decision in [ADR 0006](0006-human-admin-auth.md).
- **Date:** 2026-12-30

## Decision

BiasLens has no reader accounts and no table about readers. Saved stories, read marks, followed and hidden outlets, searches and display settings stay in the reader's browser. We do not store them. Two are sent when needed: the ids of saved stories, to load them, and search words. Our logs keep neither.

What someone reads and which outlets they follow or hide can suggest their politics. In UK law that is special category data. The safest copy is one we never hold.

## What a reader can do

On the Saved page, under "Your data in this browser":

- **See** every kind of thing we keep. The list is `apps/web/src/readerData.ts`, and a test fails if the code uses a key that is not in it or in the [privacy notice](../legal/PRIVACY_NOTICE.md).
- **Download** all of it as one JSON file.
- **Delete** all of it, including keys from older versions.

"Export bundle" moves saved stories, searches and hidden outlets to another browser.

Ranking works with none of this. The server ranks the same for everyone who sends the same request. Hidden, followed and trusted outlets are applied in the browser.

## If accounts are ever needed

The likely reason is one library on several devices. Before building it: Humza's approval, a new privacy assessment, and proof that people want it, because export and import already cover the rare case.

This is the least that would do. **None of these tables exist.**

| Table | Columns | Rule |
| --- | --- | --- |
| `users` | `user_id`, `created_at`, `last_seen_month` | Random id. No name, no exact last visit |
| `identities` | `user_id`, `provider`, `subject_hash` | Sign in through a provider. No password, no email |
| `library` | `user_id`, `ciphertext`, `updated_at` | One row, encrypted in the browser with a key we do not have, so we cannot read what was saved |

- No `read` or `preferences` table. They would show us reading habits. They belong inside the encrypted row.
- **Export:** the browser decrypts and downloads it. The server sends the `users` and `identities` rows.
- **Delete:** one call removes all three rows at once. Backups drop them within the backup period.
- An account unused for 12 months is deleted.
- Nothing about politics, health or beliefs is worked out or stored. Ranking must never read these tables.

## Not chosen

- **Accounts now:** adds sign-in, security and privacy work for a need nobody has shown.
- **An anonymous id kept on our server:** it is still personal data, and readers could not tell it was there.

## Limits

- Clearing browser data loses the library. Some browsers clear it by themselves after a week without a visit.
- Anyone using the same browser can see it.
