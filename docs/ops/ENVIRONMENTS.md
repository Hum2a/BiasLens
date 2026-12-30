# Environments

Ticket: PRJ-6048

| | Local | Preview | Staging | Production |
| --- | --- | --- | --- | --- |
| Address | `localhost:5173` and `:8787` | `biaslens-preview.humzab.workers.dev` | `biaslens-staging.humzab.workers.dev` | `biaslens.humza.website` |
| Use it for | Everyday work | Trying a branch | Checking `master` or a release before production | Readers and agents |
| Worker | Node server | `biaslens-preview` | `biaslens-staging` | `biaslens` |
| D1 | None (in memory) | `biaslens-db-preview` | `biaslens-db-staging` | `biaslens-db` |
| Search index | None | None | None | `biaslens-search` |
| R2 archive | None | None | None | `biaslens-raw` |
| Neon (Hyperdrive) | None | None | None | Yes |
| Stories | Made-up samples | Made-up samples | Made-up samples | Real feeds |
| Fetches publisher feeds | No | No | No | Yes |
| Cron | No | No | No | 06:00, 13:00, 20:00 UTC |
| AI spend | None | None | None | None unless Humza approves it |
| Secrets | None | None | None | API keys, admin token |
| Search engines | Not reachable | Blocked in `robots.txt` | Blocked in `robots.txt` | Allowed |
| Deployed by | `npm run dev:api`, `npm run dev:web` | Workflow, by hand | Workflow, by hand | Merge to `master` |

There are no queues in any environment yet.

## Deploy staging or preview

In GitHub, open Actions, choose "Deploy staging or preview", pick the branch and the environment, and run it. Or:

```bash
gh workflow run deploy-nonprod.yml --ref my-branch -f environment=preview
```

It applies migrations, loads the sample stories, deploys the Worker and runs the smoke checks. Preview holds one branch at a time: the latest run replaces the previous one.

If a branch with an unmerged migration was deployed, that migration stays in the preview database. If this causes trouble, delete and recreate `biaslens-db-preview`, then update its id in `apps/api/wrangler.toml`.

## What keeps production safe

- A Worker can only reach the resources listed for its environment in `apps/api/wrangler.toml`. `apps/api/test/environments.test.ts` fails if staging or preview lists a production database, bucket, Neon connection, route or cron.
- `scripts/seed-nonprod.ts` only writes a SQL file. The workflow applies it by naming the staging or preview environment.
- The GitHub deploy token can change any Worker or D1 database in the account, production included. The workflow only offers staging and preview, but anyone who can edit workflows on a branch could change that. Limit who has write access to the repository.

## Limits

D1's free daily limits (5 million rows read, 100,000 written) are shared by the whole account. Staging and preview stop accepting writes at 250,000 reads or 5,000 writes a day, so they cannot use up production's share.
