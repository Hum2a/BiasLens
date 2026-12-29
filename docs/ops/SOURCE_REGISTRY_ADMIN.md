# Source registry admin (PRJ-5487)

Admins can add, edit and remove publishers and feeds without a deploy. Every change saves a numbered revision holding the full registry, a field-level diff and an audit event.

## Endpoints

All need an API key with the `admin` scope.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/v1/admin/source-registry` | Active registry, current revision, validation, seed drift |
| GET | `/api/v1/admin/source-registry/history` | Revisions and audit events; filter by `targetType`, `targetId`, `limit` |
| GET | `/api/v1/admin/source-registry/history/:revision` | Full snapshot and its diff from the previous revision |
| POST | `/api/v1/admin/source-registry/publishers`, `/feeds` | Add |
| PATCH | `.../publishers/:id`, `.../feeds/:id` | Edit |
| DELETE | `.../publishers/:id`, `.../feeds/:id` | Remove |

Writes accept `expectedRevision` (409 if someone else saved first) and `changeNote`.

## Rules

- New feeds start disabled. Enabling one needs a known licence, a terms-of-service check, a robots check and no paywall.
- Metadata-only, licensed-wire and paywalled feeds cannot be enabled, and their excerpts are capped at 160 characters.
- Feed URLs must be https and contain no credentials or API keys.
- `keyEnv` accepts only approved key names, and each key may only be sent to its own provider. Approved pairs are in `FEED_KEY_HOSTS` (`packages/shared/src/sourceRegistryAdmin.ts`).
- Sitemap feeds are refused, because the `feeds` table does not accept that kind yet.
- A publisher cannot be removed while a feed uses it.
- Disabling or removing a feed, or letting its licence expire, stops polling. Its stored stories are listed for review in `GET /api/v1/admin/retention/plan`. Nothing is deleted automatically.

## How changes take effect

- The seed file is used until the first admin edit. After that the latest revision replaces it, so **later edits to the seed file have no effect in production**. `seedDrift` lists the differences to apply through these endpoints.
- Ingestion reads the current revision at the start of every run. If it cannot be read, the run is skipped, so a feed an admin stopped is never polled by mistake.
- Other requests may use a copy up to 60 seconds old.

## Undoing a change

There is no restore endpoint. Fetch the earlier snapshot from `history/:revision` and apply the old values with PATCH or POST.
