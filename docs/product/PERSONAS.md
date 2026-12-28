# Personas — agents and humans (v1)

- **Ticket:** PRJ-5418 (with PRJ-5419, 5420, 5429)
- **Status:** v1, 2026-12-28

## Primary agent personas

### 1. Meme agent (`meme-agent`)
- **Job:** Turn fresh news into a safe, funny meme for `@unsolicited.lore.drops` and related channels, fast.
- **Flow:** `pick_for_meme` (or `search_stories` + `meme_brief`) → `claim_story` → build on meme.humza.website (brief/captions/formats/deep link) → `submit_feedback` (posted URL/reason) or `report_story_issue`.
- **Tools:** MCP (primary) / REST / CLI / SDK. Key scopes: `stories:read`, `stories:claim`, `feedback:write`, `handoff:write`.
- **Success:** pick→claim→brief→posted within one session; no personal names in captions; feedback recorded; zero policy violations.
- **Limits:** risk ≥85 never returned; risk 60–84 requires `allowRisky` + human approval; claim TTL 30m default (max 4h); daily quota pick 200 / claim 50 / handoff 50; active claims max 10; rate claim 30/min.
- **Failure modes to handle:** `CLAIM_CONFLICT` (pick another/exclude), `DAILY_QUOTA` (wait for UTC reset), `UNSAFE_STORY` (choose another), `GONE` (story expired/takedown), `RATE_LIMITED` (backoff per Retry-After), stale claims (release/heartbeat).

### 2. Research agent (`research-agent`)
- **Job:** Compare how outlets frame one story; surface evidence/provenance for a human or another agent.
- **Flow:** `search_stories` (q/topic/source/bias range) → `get_story` / `get_stories` (cluster member headlines, scores, evidence, rights) → optional `rank_stories`/`explain` → report missing context/risk.
- **Tools:** read-only key scope `stories:read`; `get_stories` bulk up to 50 ids.
- **Success:** returns cited source links + transparent scores with confidence; never treats bias score as truth verdict; no full article text stored/served beyond excerpt limits.
- **Limits:** public read rate limits; no write scopes by default.

### 3. Orchestrator agent (`orchestrator`)
- **Job:** Keep the swarm unblocked: monitor health/freshness, quotas, flagged stories, and coordinate claims across meme agents.
- **Flow:** `health_check`, `/api/v1/sources/health`, `/api/v1/health/pipeline`, `/api/v1/admin/review` (admin/ops key), `list_my_claims`, `claim_batch` for pre-assigned batches, `report_story_issue`, `submit_feedback`.
- **Success:** no stale feed unnoticed; conflicts resolved without double-claims; unsafe content quarantined; quotas/kill switches respected.
- **Limits:** admin actions only with operator-approved admin key (never shared with meme agents); `allowRisky` human-approved only; no paid spend.

## Human personas

- **Humza (operator):** owns decisions (domain, spend, legal contact), admin/kill switches, moderation review queue, source registry approvals, budget guardrails. Uses reader UI + `/api/v1/health`, `/api/v1/admin/*`, Projects tickets; wants one-screen honesty about freshness/cost/risk.
- **Casual reader:** opens live river, scans headlines, compares coverage, checks "Why this order?", learns that scores are estimates; wants speed, accessibility, no popups/paywalls/tracking; reads on mobile + desktop; can use keyboard shortcuts.
- **Meme creator (human):** browses meme-hunt preset/leaderboard, sends to meme queue with brief, checks rights/risk, builds on meme.humza.website; same brief/caption guardrails as agents (human/agent parity).

## Non-personas (explicit)

- No mass-market social network users/comments; no political-opinion profiler/ad-targeting personas; no scraper/SEO-content-farm operators; no paid-API resellers.
