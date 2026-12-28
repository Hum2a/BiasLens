# BiasLens PRD v1

- **Status:** v1.0 for build (2026-12-28) — reviewed against the epic brief; Humza's open decisions tracked separately
- **Epic:** PRJ-5395
- **Owner:** Humza · implementation agents under `opencode`
- **Related:** [ADR 0001](../adr/0001-new-build-vs-revive.md), [MVP scope](MVP_SCOPE.md), [Ranking spec](../architecture/RANKING.md), [MCP tools](../architecture/MCP_TOOLS.md), [Handoff contract](../architecture/HANDOFF_CONTRACT.md), [Licensing posture](../legal/LICENSING_POSTURE.md)

## 1. Problem

Agents that craft memes for `@unsolicited.lore.drops` (and other channels) currently waste time searching the web for fresh stories, judging whether a story is memeable and checking whether a headline is safe and attributable. BiasLens gives them one trusted headline engine: fresh headlines from permitted sources, clustered across outlets, scored and explained, with a one-call pick → claim → brief flow that hands off to [meme.humza.website](https://meme.humza.website).

For humans, BiasLens is a fast reader that shows how the same story is framed differently across the press, with provenance and transparent scoring.

## 2. Goals

1. Deliver fresh, deduplicated, clustered headlines from multiple permitted sources within an hour of publication (target p95 < 30 minutes for polled feeds).
2. Rank stories on **bias/framing, virality, memeability and freshness** using explainable, versioned, deterministic scoring in v1.
3. Let an agent go from "need a meme" to a claimed story + meme brief in one or two MCP calls, with no human intervention required.
4. Keep legal risk low: metadata-only ingestion, rights flags on every field, no paywall circumvention, robots/ToS compliance, attribution and link-back.
5. Give humans a readable UI with the same data, provenance and explanations (human/agent parity).
6. Run at **$0** on free tiers for v1; no paid AI spend without Humza's approval.

## 3. Non-goals (explicit)

See [PRD section 12](#12-non-goals-recap) and PRJ-5401. In short: no article republishing or full-text storage, no paywall/login bypass, no truth verdicts or fact-check certification, no social network/comments, no personalised doomscroll feed, no ad tech, no crawler that ignores robots/ToS, no paid AI/API usage without approval, no changes to `Hum2a/26` or `Buzzer`.

## 4. Users and personas

### Agents (primary)
- **Meme agent** — runs on a schedule or on demand; wants a fresh, safe, memeable story, claims it, gets a brief, creates a meme on meme.humza.website and reports the result.
- **Research agent** — compares coverage of a story/cluster, wants search, filters, timeline, evidence and source provenance.
- **Orchestrator agent** — coordinates claims across meme agents, avoids duplicates, monitors usage/quotas.

### Humans
- **Humza (operator)** — checks pipeline health, reviews flagged stories, approves spend/decisions, uses admin kill switches.
- **Casual reader** — scans the live river, opens a story, compares coverage across outlets.
- **Meme creator** — browses memeable clusters, sends one to the meme queue with a brief.

### Key journeys
1. **Agent pick-to-meme:** `pick_for_meme` (preset + filters) → story + draft brief → `claim_story` (TTL) → edit/confirm caption → hand off via deep link/payload to meme.humza.website → `submit_feedback` (posted URL / reason). Target: < 60 s of agent time.
2. **Human morning check:** open live river → filter topics/preset → open cluster → compare side-by-side headlines → "Why this order?" → send to meme queue or read source.
3. **Operator check:** health/status endpoint/UI → source failures/staleness → disable source or kill switch → review flagged captions/stories.

## 5. Scope (v1)

### In scope (MVP)
- Source registry with legal/rights fields; enabled only for permitted RSS/Atom/API sources.
- Ingestion adapters: RSS 2.0/Atom, GDELT DOC 2.0 API, Guardian Open Platform Content API (key optional; Guardian RSS keyless fallback), BBC RSS, plus registry seeds for more outlets (some disabled/metadata-only).
- Fetch guardrails: per-host rate limits, conditional GET, timeouts, size caps, content-type checks, SSRF blocks, retries/circuit breaker, robots.txt enforcement, explicit user-agent.
- Normalisation to canonical article record (stable ID, URL canonicalisation, title, excerpt <= 280 chars, timestamps UTC, language, source, rights flags).
- Dedupe: exact content hash + near-duplicate SimHash + canonical article election.
- Clustering: incremental same-story clustering by time window + token/trigram similarity + entity/title cues; representative headline, source list, bias spread, cluster confidence.
- Scoring: deterministic v1 rubrics for bias/framing, sensationalism, virality, memeability, freshness, risk; scores include confidence, evidence and rubric version.
- Ranking: composite presets (balanced, breaking, meme-hunt, lore-drop, shitpost, wholesome, safe-viral) with per-story explanation.
- REST + MCP: search, get, rank, pick_for_meme, meme_brief, claim/reserve, release, feedback, list claims, health. Bearer keys for writes; idempotency for mutations.
- Meme handoff contract v1: story payload, brief, provenance, rights flags, caption guardrails, deep link/status.
- Reader UI: live river, filters, presets, cluster compare, spectrum, why-this-order, memeability card/queue handoff, empty/stale states, accessible palette.
- Legal/policy docs and evals: golden corpus, clustering accuracy, ranking fairness slices, memo safety, prompt-injection red team, attribution check, voice neutrality, caption validator.

### Fast-follow (after MVP)
- More sources/verticals (international, regional, primary sources, paid wire evaluations).
- Embeddings/vector search, AI-assisted summaries (only with approved spend and eval gates).
- Subscriptions/webhooks, CLI/SDK, Projects CNT integration, auth/admin console, performance feedback ingestion, monetisation.

## 6. Functional requirements

### FR-1 Source registry (PRJ-5434, 5486–5495)
- Each **publisher** has canonical `sourceId`, name, ownership, homepage, region, language, verticals, trust tier, bias seed(s), logo/attribution rules.
- Each **feed endpoint** is a separate record (`feedId`) linked to a publisher: URL, kind (rss/atom/json/gdelt/guardian/api), cadence, priority, enabled flag, licence/ToS/robots status, paywall class, excerpt limit, image rights, attribution text, last checked date, expiry alerts.
- Disabled or expired licence stops polling immediately and flags stored items for retention review. Admin CRUD with audit history is required; v1 ships seed-as-code + D1 tables + admin endpoints.

### FR-2 Ingestion (PRJ-5431, 5486, 5496–5527)
- Adapters normalise to canonical article schema; parse errors are isolated per item.
- HTTP: conditional GET (ETag/Last-Modified), 10 s timeout default, 2 MB cap, content-type allow-list, gzip/br decode handled by runtime, charset normalisation.
- Safety: reject non-http(s) URLs, block private/link-local IP literals and DNS answers, cap redirects, never follow to private hosts, reject XML with DTD/external entities (XXE/billion laughs), strip scripts/HTML from fields, never fetch article pages for full text (metadata feeds only; HTML headline extraction is deferred/not enabled).
- Rate limiting per host (default min interval + concurrency 1) and retries with exponential backoff + jitter + circuit breaker. 429/5xx respected.
- Raw payloads are optionally archived (gzipped, content-addressed) in R2; retention rules apply.

### FR-3 Normalisation & dedupe (PRJ-5431, 5446, 5616–5621)
- Canonical URL: lower-case host, remove default ports, strip tracking params (`utm_*`, `fbclid`, `gclid`, etc.), resolve AMP/print variants where safe, strip fragments; preserve meaningful query params.
- `contentHash` = SHA-256 of normalised title + excerpt + published date.
- `simhash` 64-bit over title+excerpt tokens; near-duplicate if Hamming distance ≤ 7 (tunable) and within time window + token overlap.
- Duplicate sets elect one canonical article (oldest trusted source, then completeness); others link `duplicateOf`. Reversible merge with audit event.
- Syndicated copy attributed as wire copy when title/excerpt is near-identical across outlets; counts as one cluster source but records all publishers.

### FR-4 Clustering (PRJ-5431, 5446, 5630, 5635)
- Incremental online clustering within a 72 h window (topic-dependent): assign to existing cluster if similarity ≥ threshold (token Jaccard of title/excerpt + shared named entities/time proximity), else create new cluster.
- Cluster fields: representative headline, article IDs/sources, first/last seen, topics, bias distribution (counts + median/spread), virality, memeability, risk, confidence, lifecycle state.
- Representative headline: highest completeness + trust tier; ties prefer earliest publication; never rewrite the original headline for display (explanations may paraphrase with attribution).
- Clusters expire/archive after configurable window (default 7 days, breaking 14 days), archives remain queryable.
- Clustering is deterministic and idempotent; re-cluster merge/split deferred to fast-follow.

### FR-5 Scoring (PRJ-5435–5439, 5726–5835)
- Four primary scores plus risk:
  - **bias** signed −100..+100 (left to right) for framing lean; mix of outlet prior (low confidence) + loaded-language/partisan-cue signals; never derived from party/name alone; includes `confidence` (0..1), `signals[]` with matched terms/evidence, `rubricVersion`.
  - **virality** 0..100: freshness, number of distinct outlets covering the cluster, recency of pickup, headline excitement cues (exclamation, magnitude, curiosity gap).
  - **memeability** 0..100: absurdity/incongruity, framing contrast across outlets, relatability, captionability, format fit; multiplied by risk cap.
  - **freshness** 0..100: exponential decay `100 * 0.5^(ageHours / halfLifeHours)` with half-life by topic (breaking 6 h, politics 12 h, tech 18 h, sport 12 h, evergreen 48 h; default 18 h).
  - **risk** 0..100: controversial topics, protected-characteristic targeting, unverified allegations/legal language, graphic/violence, sexual, self-harm, election integrity; thresholds: `>= 85` block, `60–84` demote/review, `< 60` normal.
- Low evidence: if fewer than N signals or unparseable text → low confidence, scores shrink toward neutral/default; never presented as high-confidence.
- Every analysis is versioned (`rubricVersion`, `model = deterministic-v1`, timestamp, inputs hash); re-scoring is idempotent.

### FR-6 Ranking (PRJ-5435, 5735, 5804–5811)
- Composite = weighted sum of normalised subscores per preset, with hard gates (risk block, stale > max age, no-rights etc.).
- Presets (v1 weights, sum 1.0):
  - `balanced`: freshness .30, virality .25, memeability .20, diversity .15, bias-certainty penalty (confidence) .10.
  - `breaking`: freshness .50, virality .35, memeability .10, diversity .05.
  - `meme-hunt`: memeability .45, virality .25, freshness .20, risk-cap .10.
  - `lore-drop`: memeability .35, fandom/topic depth .25, freshness .20, virality .10, diversity .10.
  - `shitpost`: absurdity .40, virality .25, freshness .20, risk inverse .15.
  - `wholesome`: positivity .35, memeability .25, freshness .20, risk inverse .20.
  - `safe-viral`: memeability .30, virality .25, freshness .20, risk inverse .25 (risk ≥ 60 demoted, ≥ 85 excluded).
  - `deep-dive`: cluster breadth/diversity .35, freshness .20, virality .20, source authority .15, memeability .10.
- Ranking output includes `explanation`: per-cluster top drivers with numeric contributions, active preset, weights, timestamp, and whether personalisation is off (default off).
- Ties broken by freshness then weighted score then cluster ID (stable).
- Custom weight overrides are bounded to safe ranges (each weight 0..1, risk inverse ≥ 0.10 for safe presets, sum normalised).

### FR-7 Agent MCP / REST (PRJ-5414, 5836–5870)
- MCP JSON-RPC 2.0 endpoint at `POST /api/v1/mcp`; tools list/descriptions match REST operations.
- Tools: `search_stories`, `get_story`, `rank_stories`, `pick_for_meme`, `meme_brief`, `claim_story` (alias `reserve_story`), `release_story`, `submit_feedback`, `list_my_claims`, `health_check`.
- Auth: bearer agent API key (hashed at rest, prefix lookup) for claim/feedback; read may be public for UI or keyed for agent quotas (configurable). Scopes: `stories:read`, `stories:claim`, `feedback:write`, `handoff:write`, `admin`.
- Claims: atomic conditional insert/update; one active claim per story per agent; claim has TTL (default 30 min, max 4 h), intent (`meme`, `research`, `other`), status (`active`, `released`, `expired`, `converted`). Expired claims auto-release on read/sweeper.
- `pick_for_meme` returns one best story + brief + claim token/instructions; respects exclusions (recently used/posted by agent, cooldowns, already claimed by others, risk gates).
- `meme_brief` returns angles/facts/captions/formats/risks/provenance; caption texts pass no-personal-names + loaded-language + length validators.
- Mutating requests accept `Idempotency-Key` (24 h replay).
- Responses support `mode=compact|full`; compact keeps token budget under ~2.5k tokens.

### FR-8 Meme handoff (PRJ-5456, 5878–5896)
- Versioned `MemeBrief v1` + `HandoffPayload v1` JSON Schema.
- Fields: story ID, cluster ID, original headline, source name + URL, excerpt, angles (pro/neutral/contrast, never fabricated quotes), facts with citations, caption drafts, suggested formats, risk/sensitivity, rights flags, expiry/freshness timestamp, provenance chain (`storyId`, `briefId`, `claimId`, later `memeId`/post URL), deep link into meme.humza.website.
- Attribution line: `Headline via <Source> — <link>`; no outlet logos in memes; images only if `imageRights = licensed|cc0|owned|generated`.
- No personal names in automated caption drafts; captions must be labeled as commentary/satire when appropriate. No defamatory claims.

### FR-9 Reader UI (PRJ-5433, 5936–6035)
- Live headline river home: cards show headline, source, time/freshness, cluster badge, score chips, provenance.
- Presets/filters: search, topic, source, time, bias range, risk; sort by preset.
- Cluster detail: all outlet headlines side-by-side, bias spectrum (svg/accessible), spread/confidence, representative summary, compare table, sources.
- Memeability card: score, angle, suggested formats, risk; "Send to meme queue" copies/opens handoff payload/deep link.
- "Why this order?" per card; empty/error/stale banners; dark/light tokens; WCAG AA palette; keyboard shortcuts.

### FR-10 Admin/operator (PRJ-5442)
- Health endpoints: source last success/error/lag/items, pipeline run stats, queue age, DB counts.
- Kill switches: disable ingestion, disable MCP writes, block preset, block source.
- No broad admin UI in v1; seed registry as code + scripts + minimal admin API.

### FR-11 Evals & legal gates (slice H)
- Golden corpus with labelled clusters; dedupe/clustering precision/recall; bias-ranking eval harness with anchored rubric and slice tests by outlet/topic/geography; meme safety set; prompt-injection tests; attribution/faithfulness checks; loaded-language neutrality check.
- Legal docs: copyright, ToS, privacy/GDPR data map, moderation policies, notice-and-takedown, methodology and appeals.

## 7. Data & provenance

Every story keeps: source/feed ID, original URL, canonical URL, raw GUID, fetched/published timestamps (UTC), excerpt, language, rights flags, scores with rubric/evidence, cluster ID, lifecycle state, and audit trail. See [DATA_MODEL.md](../architecture/DATA_MODEL.md).

## 8. Trust requirements (PRJ-5425, 5436, 6190)

- Every score shows rubric version, confidence, top signals/evidence, and timestamp.
- Every card shows source name, publication time, fetch time, and link to original.
- Ranking shows the exact preset weights and numeric contributions; default is non-personalised; no political-opinion profiling.
- Bias is shown as a signed estimate with uncertainty; "Low confidence" label if evidence is weak. No "true/false" claims by BiasLens.

## 9. Agent ergonomics (PRJ-5424)

- `pick_for_meme` compact response ≤ ~2.5k tokens (~10 KB); full ≤ ~8k tokens (~30 KB).
- Tool descriptions include when to use vs alternatives; errors are structured `{ error: { code, message, hint, retryable } }`.
- First-call success: `GET /api/v1/quickstart` + seeded sandbox (`demo=1` or fixtures) works with no key for read.
- Idempotency: repeat `claim_story` for same agent/story returns existing active claim; repeat feedback with same key replays.

## 10. Access model (PRJ-5423)

- Agents get named API keys with scopes, daily quotas (search/rank/pick/claim/feedback), expiry/revocation. No keys in URLs. `admin` scope only for operator; no broad grants to meme site (only `stories:read`, `stories:claim`, `feedback:write`, `handoff:write`).
- Humans: public reader read-only in v1; operator admin via `ADMIN_TOKEN` env (no user accounts in MVP). Human auth/accounts fast-follow.

## 11. Non-functional requirements (PRJ-5432, 5440–5442)

See [NFR.md](../architecture/NFR.md). Summary: freshness p95 ≤ 30 min polled feeds; API p95 < 300 ms cached, < 800 ms uncached at low load; availability 99.5% target; ingestion idempotent; free-tier caps enforced with alerts; retention per policy; accessibility WCAG 2.2 AA for core flows.

## 11b. Region and locale scope

UK-first with global English sources (Humza decision 2026-12-28, PRJ-5443; see [REGION_SCOPE.md](REGION_SCOPE.md)). UI uses British English, UTC storage with localised display.

## 12. Non-goals recap

No article republishing/full text; no paywall bypass; no truth verdicts; no social/comments; no personalised doomscroll feed in v1; no ad tech/political ads; no storing images from publishers unless licensed; no paid AI/spend without Humza; no surveillance profiling; no posting to social accounts from BiasLens (independent agents read from MCP).

## 13. Success metrics (PRJ-5468–5477)

- North star: **successful agent handoffs** (claimed story → brief → meme posted/feedback) per week.
- Freshness: median/p95 lag from source publish to available; % feeds fresh; stale alarms.
- Ranking quality: top-5 pick acceptance rate from feedback; dedupe/clustering F1; eval pass rates.
- Adoption: MCP tool calls/agent/week, pick→claim conversion, claim→feedback conversion, fallback to search.
- Cost: $/day (target $0), AI spend $0, source API quota usage.
- Trust: % stories with complete provenance; explanation coverage 100%; bias-label appeal/correction counts.
- Launch gates: golden corpus eval thresholds pass; no P1 security/legal findings open; CI green; restoration drill passed; kill switches tested.

## 14. Risks (PRJ-5480)

| Risk | Mitigation |
| --- | --- |
| Source feed changes/breaks | Per-source health, contract fixtures, isolate failures, registry disable |
| Licensing/ToS breach | Metadata-only, registry licence status, review checklist, paywall guardrail, takedown workflow |
| Bias score disputes | Explainable rubric, low-confidence labels, methodology page, appeal process, external review later |
| Bias scoring itself biased | Anchored rubrics, counterfactual swap tests, slice audits, human overrides |
| Staleness / dead pipeline | Freshness SLO + alerts, synthetic checks, heartbeat, cron/queue monitoring |
| Claim races/hoarding | Atomic claims, TTL, caps, anti-hoarding, release |
| Prompt injection via headlines | Treat all feed text as untrusted data; sanitise; never execute instructions; sandbox tool outputs; red-team tests |
| Paywall/source over-collection | Hard excerpt cap, no article-page fetching, audit logs |
| Free-tier limits | Cost model, batching, caching, kill/scale triggers, ask Humza before paid |
| Abuse/API key leak | Scopes, quotas, hashed keys, rotation, rate limits, no secrets in logs |

## 15. Open questions for Humza

See [OPEN_DECISIONS.md](OPEN_DECISIONS.md) (numbered, each with recommended default).
