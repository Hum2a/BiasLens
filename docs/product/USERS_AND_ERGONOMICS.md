# Users, journeys, ergonomics, trust, access and contention (v1 specs)

- **Tickets:** PRJ-5419, PRJ-5420, PRJ-5421, PRJ-5422, PRJ-5423, PRJ-5424, PRJ-5425, PRJ-5426, PRJ-5427, PRJ-5429
- **Status:** v1, 2026-12-28 · complements [PERSONAS.md](PERSONAS.md), [PRD.md](PRD.md) §8/§10, [AGENT_GUIDE.md](../api/AGENT_GUIDE.md), [HANDOFF_CONTRACT.md](../architecture/HANDOFF_CONTRACT.md)

## 1. Human personas (PRJ-5419)

Defined in [PERSONAS.md](PERSONAS.md#human-personas) and PRD §4:
- **Humza (operator):** owns decisions/spend/legal contact, admin keys, kill switches, moderation queue and source approvals; wants one-screen honesty and batched numbered decisions.
- **Casual reader:** scans the live river, compares coverage, checks "Why this order?"; needs speed, keyboard access, no paywalls/tracking/popups, mobile + desktop, colour-blind-safe labels.
- **Meme creator (human):** uses meme-hunt / Insights, sends clusters to the meme queue, checks rights/risk, gets the same brief guardrails as agents.
- Explicit non-personas: social-network users/comments, political ad profilers/advertisers, scrapers/content farms, paid API resellers — advertising and ad-tech are out of scope for the $0 v1 build.

## 2. Agent journey: "need a meme → published post" (PRJ-5420)

| # | Step | API/MCP call (ticket) | Timing budget | Failure branch |
| --- | --- | --- | --- | --- |
| 1 | Check tool is healthy | `GET /api/v1/health` or `MCP health_check` (PRJ-5488) | ≤ 3 s once per run | stale/degraded → keep last snapshot, continue; kill switch → stop and report |
| 2 | Pick a story + brief | `MCP pick_for_meme` or `GET /api/v1/feed` + `GET /api/v1/stories/:id/brief` (PRJ-5716, 5878) | ≤ 2 s | `422 UNSAFE_STORY`/`404 NO_STORIES` → relax filters, search fallback (PRJ-5932) |
| 3 | Reserve/claim | `MCP claim_story` / `POST /api/v1/stories/:id/claim` (PRJ-5869, 5870) | ≤ 1 s | `409 CLAIM_CONFLICT` → exclude story and return to step 2; own active claim reused |
| 4 | Read brief + provenance | brief payload in step 2 or `meme_brief` (PRJ-5878) | included | expired story (`GONE`) → pick again; risk ≥60 → require `allowRisky` + human approval |
| 5 | Generate meme on meme.humza.website | deep link / payload handoff (PRJ-5456, 5883–5889, 5907) | ≤ 60 s human/agent time | handoff expiry 6 h → refresh brief; visual asset rights `none` → generated/original assets only |
| 6 | Publish to channel | external to BiasLens (epic PRJ-4169) | — | duplicate post check (PRJ-5460) / operator gate (PRJ-5466) |
| 7 | Mark used + feedback | `MCP submit_feedback` with `outcome: posted`, `postedUrl`, optional angle fields (PRJ-5902) → emits `post.published` (PRJ-5908) | ≤ 2 s | feedback without `postedUrl` → 400; claim converted only on success |
| 8 | Heartbeat / rescue | `MCP heartbeat_claim` when `list_my_claims` shows a nudge (PRJ-5875) | before `graceUntil` | no heartbeat → claim released after grace so others can pick it |

Step timing budget end-to-end: **pick + claim + brief ≤ 5 s of machine time**, first post target ≤ 2 minutes for a warmed agent. Ticket links for transitions: claim/lease PRJ-5869/5870/5875; brief PRJ-5878/5902; handoff PRJ-5879/5883–5889; feedback PRJ-5893/5902; meme-side epic PRJ-4169 (separate project).

## 3. Human operator journey: 2-minute morning check (PRJ-5421)

1. Open `https://biaslens.humza.website` — header health/stale banner + freshness lag (muted snapshot if stale).
2. Glance **Source health** view: feed status, last success, error class, items; red/amber rows are the only alerts needing action.
3. Open **Insights → River pulse**: last-24h volume and breaking spikes; check **Memeability vs spread** for opportunity clusters.
4. Review any pending moderation items: `GET /api/v1/admin/review` (or operator curl) → approve/quarantine/takedown with one action each.
5. Approve/reject agent batches: `GET /api/v1/handoffs`/feedback summary (`GET /api/v1/admin/feedback/summary`), reply once with batched decisions (numbered, default recommended).
6. Optional one-tap escalations: pause writes or ingestion (`POST /api/v1/admin/kill`) and re-run `npm run synthetic:checks`.

Screens/actions: River (read/filter/save/share/brief/compare), Saved (export/import/clear), Source health, Insights, Methodology, Admin review/kill switches via API. Every destructive admin action takes one request body and is audit-logged (PRJ-5987+ audit tickets).

## 4. Agent failure-mode log (PRJ-5422)

Synthesised from the legacy BiasLens failure reports, the swarm workflow and v1 eval fixtures (fictional/observed patterns; no personal data):

| # | Failure mode observed when sourcing stories today | Frequency (swarm estimate) | Product requirement |
| --- | --- | --- | --- |
| 1 | Stale story presented as breaking (old date, old homepage) | High | publishedAt + fetchedAt on every payload; freshness scoring + stale banner (PRJ-5425, 5469) |
| 2 | Invented/hallucinated headline or quote not in source | Medium | metadata-only verbatim headline + canonical link; brief facts cite source field (PRJ-5878, 6110) |
| 3 | Two agents meme the same story into different accounts | High | atomic claim + TTL, conflict response shape, duplicate-meme fingerprint later (PRJ-5427, 5872) |
| 4 | Agent dies mid-build, story blocked until TTL | Medium | nudge at 75% TTL + grace release, heartbeat_claim (PRJ-5875) |
| 5 | Caption includes a real person's name | Medium | automated caption validation blocks personal names (PRJ-6109/6110) |
| 6 | Pulls paywalled or full article text | Medium | metadata-only excerpts ≤280/160, paywall flags, no article page fetch (PRJ-5510, 5608) |
| 7 | Copies publisher image into meme without licence | Medium | imageRights on every item/brief; brief only allows original/CC0/licensed/generated (PRJ-5463, 5879) |
| 8 | Stale/over-limit key or quota burn by a runaway loop | Medium | hashed keys, prefixes, daily quotas, rate limits, revocation/rotation (PRJ-5423, 5862, 5863) |
| 9 | Agent context blown by huge tool responses | Medium | compact mode, fields ranked, caps/pagination (PRJ-5424) |
| 10 | Search returns nothing and agent gives up | Medium | zero-result recovery suggestions + `search_stories` fallback hint (PRJ-5989, 5932) |
| 11 | Bias score treated as truth verdict | Medium | confidence + explanation + "estimate, not a verdict" wording everywhere (PRJ-6190, 6225) |

Each row maps to at least one shipped/planned ticket; eval fixtures cover rows 2/5/6/11 (`fixtures/evals/`).

## 5. Access model: keys, scopes, quotas, revocation (PRJ-5423)

- **Key issuance:** named per-agent bearer keys (`bl_live_...`), stored hashed (SHA-256) with only a public prefix for lookup (`API_KEYS_JSON` supports hashed-only records; plaintext shown once at `scripts/issue-key.ts` or admin `POST /api/v1/admin/keys`). Keys live in Cloudflare secrets / local gitignored `.env`/`.dev.vars`; never in chat/tickets/git.
- **Scopes:** `stories:read` (read MCP tools + REST reads), `stories:claim`, `feedback:write`, `handoff:write`, `subscriptions:write`, `admin` (operator only). `requireScope` allows admin bypass by design; read endpoints remain public for the reader UI (rate limited).
- **Per-agent quotas/limits (v1 defaults, env tunable):** daily quota pick 200 / claim 50 / handoff 50 (`DAILY_QUOTA_*`); active claims max 10; rate buckets claim 30/min, feedback 60/min, handoff 30/min, subscriptions 30/min; claim TTL default 1800 s (60 s–4 h).
- **Revocation/rotation:** admin rotate (`POST /api/v1/admin/keys/:id/rotate`) or revoke (`DELETE /api/v1/admin/keys/:id`) immediately invalidates; old hashed keys stop matching; `npm run rotate:api-keys` rotates local env secrets; see `docs/ops/SECRETS.md`.
- **Vault practice:** aligns with the Projects vault precedent — every agent gets a narrow key only on operator approval, secrets delivered via secure vault/handoff, never chat. Subscriptions require `subscriptions:write`; webhook signing secrets returned once at creation.

## 6. Agent ergonomics requirements (PRJ-5424)

Budgets (tokens estimated at ~4 chars/token on compact JSON; verified by `apps/api/test/ergonomics.test.ts`):

| Response | Budget | v1 behaviour |
| --- | --- | --- |
| `search_stories` compact, 10 items | **< 2,000 tokens** (~8,000 chars) | default `mode=compact`; each item: lean story list view (id, title, canonical url, source id/name, publishedAt, fetchedAt, lifecycle, attribution, compact scores + rubricVersion) + lean cluster (id, summary, topics, sourceIds, median/spread, confidence, lastSeenAt) + match explanation + claim state; excerpts, full score evidence and rights flags are opt-in via `get_story`/`mode=full`/`brief` |
| `pick_for_meme` compact | **< 2,200 tokens** | one best candidate: story + cluster framing + MemeBrief (angles, facts, caption drafts, risk, rights, attribution, deep link) + `claimHint`; no full member list |
| `search_stories` full | explicit `mode=full` only | adds per-story scores/evidence/members; capped `limit` max 100 |
| Pagination | cursor only | `limit` max 100, `nextCursor` opaque base64 offset; no offset guessing |
| Field ranking | fixed order | identity (id, title, url) → timestamps (publishedAt, fetchedAt) → source/attribution → scores (bias, confidence, spread, memeability, risk) → explanation; lower-value fields (full evidence, member headlines) only in full/brief |
| Truncation | explicit | `membersTruncated`, `excerptLimit`, max 280 chars; errors include short `hint` |

Rules: compact responses never include full article text, raw payloads or secrets; arrays max 50 ids per bulk request; clients should request `get_story` full only for one chosen story. Test measures JSON size ≤ 8,000 chars for 10 compact search items and ≤ 2,200 tokens for the pick payload.

## 7. Trust requirements: citations, timestamps, score evidence (PRJ-5425)

Trust checklist (all mandatory in API payloads, mirrored in PRD §8):
- Every story view includes `id`, `title`, `url` (canonical), `sourceId`, `sourceName`, `publishedAt` (nullable — UI/API render "time unknown"), `fetchedAt`, `attribution`, `lifecycle`; `get_story`/`brief`/`mode=full` additionally include `rights`, excerpt and full score evidence. The lean search list view (`search_stories` compact) keeps these trust fields plus compact scores, while excerpts/rights/full evidence stay opt-in to meet the 2k token budget.
- Every cluster has `bias {median,min,max,spread,bySource}`, `confidence`, `summary`, `topics`, and links to member sources.
- Scores always carry `biasConfidence`, `rubricVersion`/`presetVersion`, `explanation`, `contributions` (weight × value), and risk flags where present.
- Fresh lists exclude stories older than freshness window from ranking (`lifecycle`/`freshness` decay; stale health banner when ingest lag exceeds target).
- Missing/unparseable timestamps are allowed (`publishedAt: null`) but are never presented as breaking; `formatRelativeTime` says "time unknown"; fresh-list ranking applies freshness decay.
- Right-to-correction: corrections/retractions handled via source health + moderation/takedown docs.

## 8. Accessibility and readability requirements (PRJ-5426)

- **Never colour alone:** bias spectrum uses blue (left) / grey (centre) / amber (right) plus always-visible text labels ("Left-leaning estimate", "Centre-ish", signed number) and `aria-label` descriptions; pattern/hatch for sparse heatmap cells.
- **Keyboard:** skip link, j/k/o/s/m shortcuts, `Esc` closes panels, visible 3px focus rings, focus order follows grouped display; all controls are native buttons/inputs/selects.
- **Contrast & readability:** ink on paper tokens exceed WCAG AA 4.5:1; serif headline stack; line-length capped ~36rem for summaries; sans UI; font-size/touch targets documented (PRJ-6019/6021).
- **Text scaling & reflow:** rem-based typography, A−/A+ text size control (100–150%), 400% zoom / 24em reflow block stacks controls/tables with no horizontal scrolling (WCAG 1.4.10).
- **Motion:** `prefers-reduced-motion` disables transitions/smooth scroll; `prefers-reduced-data` removes shadows/gradients/skeleton animation and defaults to Scan density + paused live updates; save-data respected.
- **Screen readers:** comparison narrative summary linked with `aria-describedby`, table captions/headers, live regions for status/banner updates, `<mark>` search highlights; `sr-only` utilities.
- **Checklist for UI tickets:** labels+icons not colour alone; keyboard path for every action; contrast; reduced motion/data; focus management; accessible table alternative for charts; no time-limited UI without pause.

## 9. Multi-agent contention rules (PRJ-5427)

- **Soft hold = claim:** `claim_story`/`POST /api/v1/stories/:id/claim` creates an atomic active claim with TTL default **1800 s** (max 4 h); one active claim per story enforced by unique index (`uq_claims_active_story`).
- **Conflict response shape:** HTTP `409` problem+json `{status:409, code:"CLAIM_CONFLICT", title:"claim conflict", detail:"Story is already claimed by another agent", hint:"Pick another story or exclude it.", retryable:false}`; MCP returns the same structured error in `isError: true` result.
- **Same-agent retry:** returns existing claim with `reused: true` (idempotent), no second claim.
- **Renewal & rescue:** `heartbeat_claim` extends TTL (60 s–4 h) and marks `lastHeartbeatAt`; nudge at 75% TTL; unresponsive claims expire after grace (`CLAIM_NUDGE_GRACE_MS`, default 5 min) so others can claim.
- **Used-marking:** `submit_feedback` with `outcome: posted` converts the claim (`status: converted`) and emits `post.published`; feedback summary/events let orchestrators see used stories; duplicate-meme prevention (fingerprint registry, PRJ-5872) is the follow-on layer.
- **Operator override:** admin release (`POST /api/v1/claims/:claimId/release` as owner/operator via key), kill switches, and `admin` key can act on any claim/key; no silent agent override of another agent's claim.

## 10. New-agent onboarding (PRJ-5429)

Copyable prompt (also in README "Agent quickstart snippet"):

> You are a BiasLens meme-sourcing agent. Call `pick_for_meme` with `{ "preset": "meme-hunt" }`. If it returns a story and brief, call `claim_story` with the returned `story.id`, then read the brief's `angles`, `facts`, `captionDrafts` and `rights`. Never include personal names in automated captions; use only allowed asset sources. Build on meme.humza.website, then call `submit_feedback` with `outcome`, `postedUrl`, and optional `angleId`/`angleOutcome`/`briefVersion`. If `pick_for_meme` returns `NO_STORIES`/`UNSAFE_STORY`, call `search_stories` with a topic filter and try again; if `CLAIM_CONFLICT`, exclude that story. Call `list_my_claims` after 20 minutes to check for nudge/heartbeat.

- **First-call success target:** fresh agent gets a story + brief in **≤ 3 tool calls** (`tools/list`/init not counted, `pick_for_meme` → `claim_story` → optional `meme_brief`), verified by the onboarding transcript in PRJ-5467 and synthetic MCP check.
- Included in README (`## Agent quickstart snippet`) and `docs/api/AGENT_GUIDE.md` quickstart; example calls use placeholder keys only.
