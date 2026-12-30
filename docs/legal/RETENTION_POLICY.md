# Data retention and storage policy

- **Ticket:** PRJ-5404 (also supports PRJ-6115, 6174)
- **Status:** v1, 2026-12-28

## What we store

| Data | Store | Default retention | Notes |
| --- | --- | --- | --- |
| Raw feed/API payload (gzipped) | R2 `biaslens-raw` | **30 days** (then delete) | Content-addressed; no full article bodies beyond feed content; can disable raw archive in config |
| Normalised article record (title, excerpt <=280 chars, URL, timestamps, source, rights) | D1 `articles` | **180 days** active + archive; then purge or aggregate | Takedown deletes/marks immediately |
| Story cluster + scores + explanations | D1 `clusters`, `scores` | **365 days** | Needed for trends/evals; no personal data |
| Source registry + licence/ToS audit | D1 `sources`, `source_audit` | Life of project + 2 years | Evidence of compliance |
| Claims | D1 `claims` | 180 days after expiry/release | Agent ID, story, TTL, intent; no personal data |
| Feedback / meme outcomes | D1 `feedback` | 365 days | No personal names in captions; posted URLs public |
| API keys | D1 `api_keys` | Until revoked + 90 days audit | Only SHA-256 hash + prefix + metadata; never plaintext |
| Strikes | D1 `agent_strikes` | Kept. Count for 90 days. After that they are deleted when the agent asks for erasure | Agent name, reason, what it did, its appeal, and the reviewers' key names |
| Meme results and weight proposals | D1 `meme_performance`, `weight_proposals` | Kept, as the evidence behind any change to the scores | Post id, totals (likes, comments, shares, saves, reach, follows) and the story's scores. Proposals also have the admin key's name and reason. No reader data |
| Authenticator app setup | D1 `admin_mfa` | Until reset | Key id and the shared secret, for admin and moderator keys only |
| Request/error logs | Cloudflare logs / D1 `audit_events` | **30 days** (PII-scrubbed) | No keys, no IP in app logs; request ID only |
| Reader reports | D1 `content_reports` | 365 days, deleted when an admin opens the report queue | Story, reason, optional note and appeal text. No name, email or IP address |
| Feed picture fingerprints | D1 `picture_first_seen` | Kept, so a picture used again later can be recognised | Hash of the picture address, first story id, outlet and date. No picture, no address |
| Suggested outlets | D1 `source_suggestions` | Website and outcome kept, so the same request is not vetted twice. Notes deleted when rejected, and at most 5 kept | Website, optional country and note. No name, email or IP address |
| Tasks given to agents | D1 `agent_tasks` | Kept. Deleted when either agent asks for erasure | Agent names, instructions and answers |
| Review decisions | D1 `review_decisions` | Kept while the scorers are in use, as the record behind their accuracy figures | Reviewer key name, reason, the call and any correction. No reader data |
| Moderation/takedown records | D1 `moderation_events` | 2 years | Minimal legal record |

## Rules

1. **No full-text storage:** excerpt is truncated to source limit (default 280 chars, paywall 160) at ingestion; raw payload archiving is optional and short-lived (30 days) for debugging/replay; it is never served publicly.
2. **No personal profiling:** no user accounts or political-opinion profiles in v1; no ad tech; no cross-site tracking. Anonymous UI metrics only if aggregate and privacy-preserving.
3. **Takedown/expiry:** disabling a source or licence expiry immediately stops polling and flags stored items for review; takedown purges served content within 5 business days (faster where required).
4. **Deletion:** scheduled cron performs retention sweeps, records counts (no content) in audit log. Backups (D1 Time Travel) age out per provider limits; restoration drills documented.
5. **Corrections:** corrections/updates to article/cluster create new versions; old score versions kept for audit, invalidated in feed.
6. **Secrets:** never in DB/logs; Cloudflare secrets / vault only; rotation documented in security runbook.
7. **DSAR:** v1 has no human accounts; agent keys can be revoked/deleted by operator on request. Privacy contact = `biaslens@humza.website` (Humza decision 2026-12-28).

## Retention review triggers

- Source licence expired/disabled → flag items older than 30 days for purge review.
- Takedown notice → immediate purge/hide; audit retained.
- Quarterly operator review of storage sizes against free-tier limits (5 GB D1, 10 GB R2).
