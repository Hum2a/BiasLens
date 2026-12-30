# Old Firestore data: what it holds and what to do with it

- **Tickets:** PRJ-6133 (audit), PRJ-6137 (migration)
- **Date:** 2026-12-30
- **Method:** read from the archived code (tag `legacy-2025-archive`). The database itself was not read: the old site is paused, and the keys in the old code are treated as exposed, so nobody should use them.

## What the code wrote

One collection, `Articles`, written by hand-run batch `server/main.py`. The site only read it. No code creates users, saves reader choices or uploads files.

| Field | Where from | Notes |
|---|---|---|
| `source` | Name of the service it was fetched from | Not the outlet, so the outlet is only known from the web address |
| `title` | Feed or API | |
| `description` | Feed or API | Kept whole. Ours stop at 280 characters |
| `url` | Feed or API | Empty for GDELT rows |
| `published` | Feed or API | Left as each service wrote it, so formats differ |
| `sentiment`, `sentiment_score`, `political_bias` | Old word lists | Replaced; see [SALVAGE_INVENTORY.md](SALVAGE_INVENTORY.md) |

The document's id is its web address with `https://` removed and `/` changed to `_`. Rows with no address share an empty id, which Firestore rejects.

**Personal data:** no author field and no reader data. Names of people in the news can appear in headlines.

## Decision: do not migrate

| Data | Decision | Why |
|---|---|---|
| Articles | Do not migrate. Delete with the project | The newest is from January 2025. We keep article records for 180 days ([RETENTION_POLICY.md](../legal/RETENTION_POLICY.md)), so all of them would be past it on arrival. The topic was mostly "technology". ADR 0005 approved retiring the project |
| Tone and lean scores | Do not migrate | Made by a method we dropped, and not comparable with ours |
| Outlet lean table | Already copied | `data/outlet-bias-seeds.json` |

So no migration code is needed. If the console shows anything other than `Articles`, stop and look again before deleting.

## Left to do in the Firebase console (Humza)

1. Open Firestore. Note the collections and the number of documents.
2. Open Authentication and Storage. Both should be empty.
3. To keep a private copy, export `Articles` and store it off the public repository. Suggested: keep none.
4. Turn off public reads, then revoke the web and admin keys.
5. Delete the project. This cannot be undone.
