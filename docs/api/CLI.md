# BiasLens CLI

- **Tickets:** PRJ-5914, PRJ-5915, PRJ-5918, PRJ-5920
- **Package:** `@biaslens/cli` (`packages/cli`), bin `biaslens` after build; dev via `npm run cli -- <command>`

## Setup

```bash
npm install
npm --workspace @biaslens/cli run build
# optional: link globally
npm link --workspace @biaslens/cli

export BIASLENS_BASE_URL="https://biaslens.humza.website"   # default
export BIASLENS_API_KEY="..."                               # only for claim/feedback/handoff; get from vault, never commit
biaslens health
```

Keys are read from the environment only (never passed as arguments, so they don't leak into shell history/process lists). Prefer `BIASLENS_BASE_URL` over `--base`.

## Commands

| Command | REST/MCP equivalent | Notes |
| --- | --- | --- |
| `biaslens search [query]` | `search_stories` | `--preset --topic --source --limit --mode --cursor` |
| `biaslens pick` | `pick_for_meme` | `--preset --allow-risky --exclude id,id --mode`; prints brief + claim hint |
| `biaslens rank` | `rank_stories` | `--preset --limit --mode --explain` |
| `biaslens get <id>` | `get_story` | accepts `st_...` or `cl_...`; `--mode full` |
| `biaslens brief <id>` | `meme_brief` | `--preset --mode`; prints angles/facts/captions/rights/attribution/deep link |
| `biaslens claim <id>` | `claim_story` / `reserve_story` | `--intent meme|research|other --ttl seconds --idempotency-key` |
| `biaslens release <claimId>` | `release_story` | owner or admin |
| `biaslens heartbeat <claimId>` | `heartbeat_claim` | `--ttl` extends active claim up to 4h |
| `biaslens claims` | `list_my_claims` | `--all` includes released/expired/converted; `--status` |
| `biaslens feedback <storyId>` | `submit_feedback` | `--reason dud|stale|risky|duplicate|great|unsafe|wrong_facts|other --outcome posted|draft|rejected --url <postedUrl> --claim <claimId> --note` |
| `biaslens report <storyId>` | `report_story_issue` | `--issue wrong_facts|stale|unsafe|duplicate|other --note` |
| `biaslens handoff <storyId>` | `POST /api/v1/handoff` | `--claim <claimId> --preset --format`; prints deep link + attribution |
| `biaslens caption validate <text>` / `--file f` | `POST /api/v1/captions/validate` | exit 2 when blocked; prints violation codes |
| `biaslens health` | `health_check` | freshness, counts, kill switches |
| `biaslens completions bash|zsh|powershell` | — | shell completion scripts |
| `biaslens version` / `help` | — | — |

Global options: `--json` (machine-readable output), `--base <url>`, `--no-retry`. Exit codes: `0` ok, `1` usage/local validation, `2` API error or blocked caption, `3` network error.

## Retry/backoff policy (PRJ-5918)

- Retries network errors and HTTP `429, 500, 502, 503, 504` up to **3 attempts total** with exponential backoff (`300ms`, `600ms`) + jitter-free base (configurable for tests); respects `Retry-After` (capped 5s).
- Every POST carries an `Idempotency-Key` (generated once per command and reused across retries) so retrying `claim`, `feedback`, `handoff` is safe; server replays the original response for 24h.
- Does **not** retry `400/401/403/404/409/410/422`; prints problem `code`, `detail` and `hint` to stderr, never prints the API key.

## Example agent flow

```bash
biaslens pick --preset meme-hunt --json > /tmp/pick.json
STORY=$(node -e "console.log(require('/tmp/pick.json').story.id)")
biaslens claim "$STORY" --intent meme
biaslens brief "$STORY"
biaslens handoff "$STORY" --claim "$CLAIM_ID" --format headline-remix
biaslens feedback "$STORY" --claim "$CLAIM_ID" --reason great --outcome posted --url "https://instagram.com/p/..."
```
