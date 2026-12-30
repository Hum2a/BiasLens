# Restore drill, 30 December 2026

**Result: passed.** The nightly backup restores to a working site. Everything ran on real production data, restored on a local machine, except Time Travel, which ran on the staging database.

| Step | Result | Time |
| --- | --- | ---: |
| Fetch the stored export (3.0 MB, 35 MB unpacked) from R2 | Same size as when it was stored | 7 s |
| Test-restore with `backup:verify` | 2,107 stories, 2,183 clusters, 2,930 links | 2 s |
| Restore into a new local D1 database | Same counts | 38 s |
| Apply the migration added since the backup | `0043` applied | 8 s |
| Start the Worker on it | Health check answers | 8 s |
| `synthetic:checks`, a search and an MCP tool call | All passed | 3 s |
| Time Travel: break every story title and delete the audit log on staging, then restore | All 18 titles and 2 audit events back | 7 s |
| Replay raw payloads from R2 (6 outlets) | See below | n/a |

**Recovery time:** about 70 seconds of machine time from the export, or 7 seconds with Time Travel. Finding the problem and deciding what to do will take longer. The target is 4 hours.

**Data loss:** the backup was made about 5 hours after its newest story was published. The most that can be lost is 24 hours.

## Raw payload replay

All 12 payloads fetched matched their stored hash. Six of them had links to stories in the export. Parsing those again gave:

| | Count |
| --- | ---: |
| Linked stories | 290 |
| Found again | 287 |
| Same story id | 287 |
| Same content hash and simhash | 284 |

The outlets most likely edited the other stories in a later fetch, which this drill did not check.

## Found and fixed

- `backup:verify` called a good backup "not usable" if a migration had been added since. `--restoring` now accepts it and lists the migrations to apply.
- The old guide named the wrong file path, retention and export command.

## Not tested

- Restoring an export into a new remote database. It would use most of the day's free writes.
- Losing the whole Cloudflare account.
