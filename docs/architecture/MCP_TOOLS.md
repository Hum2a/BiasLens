# MCP tools and REST parity

- **Tickets:** PRJ-5414, PRJ-5836–5848, PRJ-5852, PRJ-5857, PRJ-5858–5865
- **Endpoint:** `POST /api/v1/mcp` (JSON-RPC 2.0, Streamable-HTTP style single JSON response; `GET /api/v1/mcp` returns tool manifest). Auth: `Authorization: Bearer bl_...` (read can be public in UI mode; writes always keyed). Never keys in URLs/logs.
- **REST base:** `/api/v1`. OpenAPI 3.1 at `/api/v1/openapi.json`. Errors follow `application/problem+json` (`{ type, title, status, detail, code, hint?, retryable? }`).

## MCP methods

- `initialize` → `{ protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "biaslens", version } }`
- `tools/list` → tool definitions with strict JSON Schemas
- `tools/call` → `{ content: [{ type: "text", text: JSON }], structuredContent, isError }`
- `notifications/initialized` accepted (no response)
- `ping` → `{}`

## Tools

| Tool | REST parity | Purpose | Key inputs | Key outputs |
| --- | --- | --- | --- | --- |
| `pick_for_meme` | `POST /api/v1/pick` | One-call best story + draft brief + claim | `{ preset?, filters?, allowRisky?, excludeStoryIds?, mode?, agentContext? }` | `{ story, cluster, brief, ranking, claimHint }` compact by default |
| `search_stories` | `GET /api/v1/stories` | Find stories/clusters by text/filters | `{ q?, topic?, sourceId?, language?, preset?, since?, until?, sort?, older?, facets?, limit?, cursor?, mode? }` | `{ items[], nextCursor, total, correctedQuery?, facets? }` |
| `get_story` | `GET /api/v1/stories/:id` | Full dossier for a story or `cl_` cluster | `{ id, mode?, version? }` | story/cluster, sources, scores, evidence, provenance, claims summary |
| `get_stories` | `POST /api/v1/stories/batch` | Bulk dossiers for up to 50 ids; per-id errors isolated | `{ ids[], mode? }` | `{ items: [{ id, ok, ...dossier | error }], requested, ok }` |
| `rank_stories` | `POST /api/v1/rank` | Ranked list with explanations | `{ preset?, weights?, filters?, limit?, mode?, explain? }` | `{ preset, weights, contractVersion, rankingKey, items[] }`. See [RANKING_CONTRACT.md](RANKING_CONTRACT.md) |
| `meme_brief` | `GET /api/v1/stories/:id/brief` | Structured creative brief | `{ id, preset?, tone?, mode? }` | `MemeBrief v1` (including `labels` + `summaryStatus`) + handoff payload |
| `compare_presets` | `GET /api/v1/presets/compare` | A/B compare named presets for one story/cluster (`?storyId=&left=&right=` or `?presets=a,b,c`) | `{ storyId, left?, right?, presets? }` | `{ presets[] (rank/composite/weightsPercent/status/risk), delta, recommended, fallback }` |
| `source_profile` | `GET /api/v1/sources/:sourceId/profile` | Who owns an outlet, its lean estimates over time, corrections, topics and headlines; also a page at `/sources/:sourceId` | `{ id }` | `{ facts[], ownershipHistory[], leanHistory[], corrections[], topics[], recentHeadlines[] }` |
| `compare_sources` | `GET /api/v1/sources/compare?a=&b=` | Two outlets side by side, and events both covered with each headline; also a page at `/sources/compare?a=&b=` | `{ a, b }` | `{ a, b, shared[], sharedCount, metrics, note }` |
| `get_story_versions` | `GET /api/v1/stories/:id/versions` | Every headline and summary an outlet used for a story, with minor and material changes | `{ id }` | `{ current, changes[], materialCount, note }` |
| `get_agents` | `GET /api/v1/agents` | Who works on BiasLens, status and overturn rate | `{}` | `{ items[] (name, role, status, lastWork, review), note }` |
| `get_taxonomy` | `GET /api/v1/taxonomy` | Topic ids and other names, and the share of stories with no topic | `{ kind?, find? }` | `{ terms[], coverage }` or `{ find, term }` |
| `get_name_coverage` | `GET /api/v1/names`, `GET /api/v1/names/:slug` | Coverage of one person, place or organisation | `{ slug?, q?, limit? }` | `{ status, name, entity, groups[], lean, tone, days[], related[], notThese[] }` or `{ items[] }` |
| `get_tasks` | `GET /api/v1/tasks/mine` with a key, `GET /api/v1/tasks` without | Tasks for you and tasks you gave | `{}` | `{ toDo[], given[], agents[] }` or `{ items[] }` |
| `assign_task` | `POST /api/v1/tasks` | Give an agent a task on a story | `{ storyId, kind, priority?, instructions?, assignee?, allowDuplicate? }` | `{ task }`, or 409 `DUPLICATE_TASK` |
| `update_task` | `POST /api/v1/tasks/:taskId` | Start, finish, decline or cancel a task | `{ taskId, status?, note?, resultUrl?, seen? }` | `{ task }` |
| `get_source_suggestions` | `GET /api/v1/source-suggestions`, `GET /api/v1/source-suggestions/:domain` | Outlets readers suggested and what was decided | `{ domain? }` | `{ waiting, items[] }` or `{ suggestion }` |
| `get_evidence` | `GET /api/v1/clusters/:id/evidence` | Why a story was grouped, scored and flagged, and what people changed | `{ id }` | `{ grouping (rule, items[]), event (type, who[], where[], when, each with confidence), headlineSupport (status, issues[] with the word and its place), consensus (agreed[], disputed[]), scores (rule, items[]), flags[], history[] }` |
| `get_headline_contrasts` | `GET /api/v1/contrasts` | Stories where two outlets' headlines differ most in tone | `{ limit?, includeSerious? }` | `{ items[] (contrast, warmer, colder, risk, format), note }` |
| `get_omissions` | `GET /api/v1/clusters/:id/omissions` | Names some outlets mention and others leave out | `{ id }` | `{ items[] (name, confidence, mentionedBy[], notMentionedBy[]), note }` |
| `activity_feed` | `GET /api/v1/activity` | Recent actions by agents, human editors and the pipeline; `kind`, `action` and `actor` filters combine (`activity-v1`) |
| `trending_terms` | `GET /api/v1/trends` | Windowed trending keyphrases vs baseline (boilerplate/source names filtered) | `{ windowHours?, baselineHours?, limit? }` | `{ version, windowHours, baselineHours, computedAt, terms[] (velocity/trendScore/clusterIds/provenance) }` |
| `misinformation_risk` | `GET /api/v1/stories/:id/misinformation-risk` | How poorly verified a story is, with reasons and matching fact-checks | `{ id }` | `{ score, band, contributions[], factChecks[], needsReview[] }` |
| `story_claims` | `GET /api/v1/stories/:id/claims` | Atomic claims with modality and who makes each one | `{ id }` | `{ version, claims[], canonical, quarantined[], minConfidence, note }` |
| `official_figures` | `GET /api/v1/official-figures` | Official UK inflation, unemployment, pay and GDP figures, and a check of a line against them | `{ text?, at? }` | `{ version, series[], checks[{text,claimed,status,reason,official}]?, credit, note }` |
| `claim_graph` | `GET /api/v1/stories/:id/claim-graph` | The claims in a story, linked to the reports, fact-checks, official publications and names behind each. Every link has a source and time | `{ id, claimId?, limit? }` | `{ version, nodes[], edges[{from,to,kind,source,at}], orphans[], totalClaims, truncated, compared, note }` |
| `evidence_pack` | `GET /api/v1/stories/:id/evidence-pack` | Token-bounded evidence pack per claim (verdict + taxonomy, corrections, independent origin evidence, stance split, risk notes) | `{ id, budgetTokens? }` | `{ version, verdict{status,label,confidence,rationale,provenance,taxonomy}, factCheckLinks[], primaryEvidence[], corroboration{credits,independentOriginCount,independentOrigins,syndicationGroups,origins}, stanceSplit, riskNotes[], meta }` |
| `claim_story` (alias `reserve_story`) | `POST /api/v1/stories/:id/claim` | Time-boxed claim/reserve | `{ id, intent?, ttlSeconds?, idempotencyKey? }` | `{ claimId, expiresAt, status, storyId, agent }` or 409 with current holder |
| `claim_batch` | `POST /api/v1/claims/batch` | Bulk claim up to 20 stories; per-story results (claimed/reused/conflict), outer Idempotency-Key | `{ storyIds[], intent?, ttlSeconds?, idempotencyKey? }` | `{ results[], requested, claimed, reused, failed }` |
| `release_story` | `POST /api/v1/claims/:claimId/release` | Release claim early | `{ claimId }` | `{ claimId, status: "released" }` |
| `list_my_claims` | `GET /api/v1/claims/mine` | Active/recent claims for caller | `{ status?, includeExpired? }` | `{ items[] }` |
| `submit_feedback` | `POST /api/v1/feedback` | Outcome/rejection feedback | `{ storyId, claimId?, reasonCode, outcome?, postedUrl?, note? }` | `{ feedbackId, recorded }` |
| `health_check` | `GET /api/v1/health` | Freshness, sources, queue, DB, kill switches | `{}` | `{ status, freshness, sources: {ok,stale,down}, version }` |
| (alias) `meme_brief` handoff | `POST /api/v1/handoff` | Create handoff record + deep link | `{ storyId, claimId?, briefId, format? }` | `{ handoffId, deepLink, expiresAt, payload }` |

## Caching & admin keys (PRJ-5853, PRJ-6108)

- Public GET reads (`/feed`, `/stories`, `/stories/:id`, `/sources`, `/sources/health`, `/health`, `/openapi.json`) return `ETag` + `Cache-Control` (`public, max-age=…, stale-while-revalidate=…`) and honour `If-None-Match` → `304`. Responses to requests with `Authorization` are forced `Cache-Control: private, no-store`.
- Admin key management (admin scope only): `POST /api/v1/admin/keys` `{agent, scopes, expiresInDays?, label?}` issues a scoped key (plaintext returned once, hash stored), `GET /api/v1/admin/keys` lists metadata without hash/plaintext, `DELETE /api/v1/admin/keys/:id` revokes by id/prefix.

## Error codes

`400 VALIDATION_ERROR`, `401 UNAUTHORIZED`, `403 FORBIDDEN_SCOPE`, `404 NOT_FOUND`, `409 CLAIM_CONFLICT` (with holder/expiry), `410 GONE` (takedown), `422 UNSAFE_STORY` (risk block; hint suggests alternatives), `429 RATE_LIMITED` (Retry-After), `500 INTERNAL`, `503 KILL_SWITCH`.

## Response modes

- `compact` (default for pick/rank/search): story id, title, excerpt, source, url, publishedAt, scores summary, preset score, top why, brief (for pick). Target ≤ 10 KB / ~2.5k tokens.
- `full`: includes all scores, evidence signals, sources in cluster, provenance, claim state, brief sections. ≤ 30 KB / ~8k tokens (cap enforced; oversized arrays truncated with `truncated: true`).

## Claim semantics

- Atomic: `INSERT ... ON CONFLICT` / conditional update ensuring at most one active claim per story (other agents blocked while active). Same agent re-claim returns existing claim (idempotent).
- TTL: default 30 min, max 4 h, capped by config. Expired claims are treated as released lazily and by 5-min sweeper.
- Multiple agents on same story: 409 `CLAIM_CONFLICT` with `{ holder: { agentPrefix, expiresAt }, suggestion: "pick another or wait" }`. Agent aliases are public keys, never emails/secrets.
- `reserve_story` alias calls `claim_story`.

## Auth & keys (v1)

- `API_KEYS_JSON` secret (JSON array of `{ id, hash, agent, scopes, expiresAt? }`) or D1 `api_keys` table (hashed SHA-256). Seed dev key generated by script (not committed). Scope check per tool: read tools `stories:read` (or public if `ALLOW_ANON_READ=1`), claim `stories:claim`, feedback `feedback:write`, handoff `handoff:write`, admin `admin`.
- Keys shown once on issue; store hash + prefix (`bl_live_ab12…`). Never log Authorization headers. Key rotation with overlap supported by multiple active hashes.

## Quickstart for agents

1. `GET /api/v1/quickstart` or MCP `pick_for_meme` `{}`.
2. Read `story.id`, `brief.angles`, `brief.risks`; pass `allowRisky` only for non-safe presets or human-approved use.
3. Claim: `claim_story` `{ id: story.id, intent: "meme" }`; keep `claimId`.
4. Build meme on `https://meme.humza.website` using brief/caption drafts; captions pass `validateCaption`.
5. `submit_feedback` with `outcome: "posted"` and `postedUrl` or `reasonCode` (dud/stale/risky/duplicate/great).
