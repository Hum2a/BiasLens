# Metrics, experiments, reporting, roadmap, risks and product decisions

- **Tickets:** PRJ-5468, PRJ-5469, PRJ-5470, PRJ-5471, PRJ-5472, PRJ-5474, PRJ-5475, PRJ-5476, PRJ-5477, PRJ-5478, PRJ-5479, PRJ-5480, PRJ-5481, PRJ-5482, PRJ-5484, PRJ-5407, PRJ-5405, PRJ-5408, PRJ-5409, PRJ-5413, PRJ-5416, PRJ-5428
- **Status:** v1, 2026-12-28 · companion to [PRD.md](PRD.md), [USERS_AND_ERGONOMICS.md](USERS_AND_ERGONOMICS.md), [HANDOFF_LIFECYCLE_SPEC.md](HANDOFF_LIFECYCLE_SPEC.md), [ADR 0005](../adr/0005-humza-decision-batch.md)

## 1. North-star and supporting success metrics (PRJ-5468)

| Metric | Formula | Data source | Cadence |
| --- | --- | --- | --- |
| **North star: picked stories converted to published memes per week** | distinct stories with `feedback.outcome = posted` (and `postedUrl`) in week ÷ distinct stories picked/claimed that week × picked stories count; primary count = posted stories | `feedback`, `claims`, `post.published` events, handoff records | weekly |
| Freshness at pick | median & p90 minutes between `publishedAt` and `claim.createdAt` (or pick time) | stories + claims | weekly |
| Pick rate / conversion | `pick→claim` = claims ÷ picks; `claim→posted` = posted feedback ÷ claims | daily_usage, claims, feedback | weekly |
| Reject reasons mix | count of feedback by `reasonCode` (`stale`, `dud`, `risky`, `duplicate`, `wrong_facts`, `unsafe`, `other`) ÷ total | feedback | weekly |
| Agent adoption | active keys calling pick/search; calls per active agent; fallback-to-search rate | request/audit logs, usage ledger | weekly |
| Safety | caption guardrail blocks, takedowns, unsafe picks, complaints | moderation events, feedback | weekly |

Review cadence: weekly one-page report (see §7), 30/60/90 gate review (§9), monthly ranking/calibration review (HANDOFF_LIFECYCLE_SPEC §B3). All metrics are aggregate/agent-level only; no reader tracking.

## 2. Freshness metrics and stale-data alarms (PRJ-5469)

- **Metrics:** median and p90 story age in top-10 feed/pick (`now - publishedAt`), per-source `lastSuccessAt`/lag minutes, percent feeds fetched within cadence, latest fetched timestamp, count of stories with null timestamp in top-10 (target 0).
- **Alarm thresholds:** `stale` when latest `fetchedAt` older than **45 min** (target poll ≤30 min) or freshness lag > 60 min; `no_fresh_story` when no story published/fetched in top-10 within **6 h** for non-quiet hours (or feed success count = 0 in last 3 cycles); per-source degraded after 3 consecutive failures / 30 min without success.
- **Channels:** API health response `freshness.stale` drives UI banner + MCP `health_check` warning; operator notification via Ops log/email (`LEGAL_CONTACT`/ops webhook optional, see OBSERVABILITY.md); synthetic check fails if `/api/v1/health` reports stale or lag > threshold.
- **Alarm test procedure:** `npm run smoke:live` offline? — unit test `/api/v1/health` with old `fetchedAt` returns `freshness.stale=true`; `npm run synthetic:checks -- --base <url>` asserts healthy production; simulated stale test via fixture clock in API tests (`apps/api/test/health.test.ts`).

## 3. Ranking quality metrics (PRJ-5470)

- **Labels:** weekly human/agent labelling ritual of top-12 `meme-hunt` and `balanced` candidates: labels `pick-worthy` / `ok` / `dud` (meme) and `left/centre/right` lean bucket with confidence (bias calibration). Two labellers minimum; disagreements recorded.
- **Metrics:** precision@10 = pick-worthy items in top 10 ÷ 10 (target ≥ 0.6 v1, ≥ 0.75 by day 90); recall of known gold items; inter-rater agreement (Cohen's κ target ≥ 0.6 for pick-worthy; weighted κ ≥ 0.5 for lean); calibration error (predicted confidence vs agreement); rejection-adjusted precision (duds reported via feedback).
- **Calibration sets:** versioned `fixtures/evals/golden-clusters.json` + new labels stored with date, rubric/preset version, labeller initials; changes versioned (`evals-v1`, `evals-v2`) and never overwritten.
- **Labelling workflow (<30 min/week):** Monday 15-min pass — open generated labelling sheet (12 items × 2 presets with headlines + brief angles, no identities needed), two labellers independently mark 3-point labels (10 min), resolve disagreements in 5 min, commit JSON to eval set; results appear in weekly report and experiment gate (§6). Agents may be labellers with human spot-check.

## 4. Agent adoption metrics (PRJ-5471)

- **Tracked per agent (aggregate, no secrets):** calls by tool (pick/search/rank/brief/claim/feedback/handoff/events), unique active agents/day, `pick_for_meme` share vs `search_stories` fallback, pick→claim conversion, error rate (4xx/5xx incl. NO_STORIES/CLAIM_CONFLICT/RATE_LIMITED), repeat usage (agents active ≥2 weeks), time-to-first-pick for new keys, quota headroom.
- **Targets:** majority of meme batches (≥70%) start with a story pick rather than open search; ≥50% of pick calls convert to claim; new key first pick ≤ 3 calls; monthly agent survey (3 questions: freshness, brief usefulness, blockers).
- **Dashboard:** weekly adoption table in report + admin usage endpoint/summary; data from request/audit logs + daily_usage + claims/feedback.

## 5. Cost metrics per source and per picked story (PRJ-5472)

All v1 infrastructure is $0 free tier, so metrics track **resource/quota burn** (D1 rows read/written, Workers requests, fetch subrequests, storage) valued at $0 plus hypothetical overage unit prices for trigger thresholds:
- **Per source:** polls/day × fetch & DB cost; `costPerAvailableStory = source resource cost ÷ stories available`; `yield = available stories per poll`; error/retry waste; bytes stored.
- **Per picked story:** total monthly resource cost ÷ picked stories; cost per posted meme; quota burn share.
- **Budget alerts:** at 60%/80%/95% of any free-tier allowance (Workers requests 100k/day, D1 rows 5M/day, storage 5 GB, R2 10 GB, cron/queue limits) → operator alert; kill switches if ≥95% sustained.
- **Source retirement rule:** priority 4-5 source with yield < 1 usable story per 10 polls and >95% errors for 14 days → disable candidate in source review (health lifecycle quarantined/retired); operator approves; record in source audit.

## 6. Experiment framework for ranking weights (PRJ-5474)

1. Hypothesis + metric (precision@10 / claim conversion / diversity guardrail).
2. Shadow ranking offline on fixed calibration set + last 30 days dataset; record delta table (precision@10, coverage, risk demotions, topic balance).
3. Gate: **no weight/preset change ships without eval delta recorded** in `RANKING_CHANGELOG` / experiment record (ticket + before/after metrics).
4. Staged rollout: 10% → 50% → 100% via env/preset version toggle; rollback = previous preset profile (`PREVIOUS_RANKING_PROFILE` / preset version pin) in one release; monitor fairness metrics (source/topic representation, risk false negatives).
5. Experiments never loosen risk thresholds (≥85 hard exclude; 60–84 demote/approval); safety changes ship immediately outside experiments.

## 7. Reporting cadence and decision digest (PRJ-5475)

- **Weekly one-page report** (owner: operator/Humza; generated from metrics above): north star + trend, freshness, pick conversion, top rejection reasons, source health (healthy/degraded/quarantined), guardrail/moderation incidents, decisions needed (numbered with recommended defaults, batched).
- **Decision digest integration:** when nothing needs a decision, report says **“all green — no decisions needed”** (silent option: no ping; visible in repo/docs or Projects digest only). When decisions are needed, send one batched list with deadlines/defaults per §16.
- Template stored in `docs/ops/REPORT_TEMPLATE.md` (or report tooling) and linked from launch checklist; report archived weekly; review cadence matches 30/60/90 gates.

## 8. Data quality metrics (PRJ-5476)

Per source and globally: field completeness (title, canonical URL, publishedAt, sourceId, excerpt), timestamp sanity rate (parseable, within 1990..now+2d, timezone-normalised), URL liveness sample (weekly HEAD/GET sample of 20 canonical URLs per source via SafeFetcher respecting robots — no article content fetch beyond headers), duplicate rate, HTML residue/malformed entity rate, excerpt cap compliance (≤280, paywall ≤160). Thresholds: timestamp sanity < 90% or required-field completeness < 98% → source `degraded`; URL sample liveness < 80% → investigate link/canonicalisation; >5% malformed text → parser bug ticket. Dashboard ties into Source health lifecycle (HANDOFF_LIFECYCLE_SPEC §B5) and ingestion run summary rejection counts.

## 9. 30/60/90-day targets (PRJ-5477)

| Horizon | Pick→claim | Claim→posted | Freshness p95 (poll→available) | Top-10 freshness (median) | Agent adoption | Meme output | Quality/safety |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Day 30** | ≥ 50% | ≥ 40% | ≤ 35 min | ≤ 90 min | ≥ 1 regular agent (≥3 weeks/week), pick-first ≥ 60% | ≥ 10 posted memes/week | 0 policy violations; precision@10 ≥ 0.6; uptime ≥ 99% |
| **Day 60** | ≥ 60% | ≥ 50% | ≤ 30 min | ≤ 60 min | ≥ 2 agents, pick-first ≥ 70% | ≥ 20/week | precision@10 ≥ 0.7; source pool ≥ 20 enabled; stale alarms < 3/week |
| **Day 90** | ≥ 65% | ≥ 55% | ≤ 30 min (p95) | ≤ 45 min | majority of meme batches start with pick; retention ≥ 2 months | ≥ 30/week | precision@10 ≥ 0.75; κ ≥ 0.6; no P1 incidents unresolved > 7 days; cost $0 |

Reviewed at each phase gate; miss triggers remediation plan or sunset review (§15).

## 10. Phased roadmap (PRJ-5478)

| Phase | Scope | Entry criteria | Exit gate |
| --- | --- | --- | --- |
| **P0 MVP** (shipped) | Metadata ingestion 16+ enabled feeds, cluster/score/rank, REST+MCP, claims/brief/handoff, reader river+compare, D1, legal docs, CI/deploy | Repo scaffold + decisions | Live on `biaslens.humza.website`; synthetic checks pass; 0 critical security issues; ≥50 core tickets closed |
| **P1 Ranking depth & agent loop** | Evals/calibration, feedback angles, ranking changelog, webhooks/subscriptions, claims rescue, saved/insights UI, more sources (UK/India/AU/NZ/WHO) | P0 live + ≥1 agent using pick | Precision@10 ≥ 0.7 on calibration set; pick-first ≥ 70%; 30+ tickets in slice D/E closed |
| **P2 Human UI polish & scale prep** | Accessibility audit/reflow, saved/library/search, insights, performance budget, moderation console, source expansion (vertical/primary), caching/read-path optimisation | P1 gates | WCAG 2.2 AA audit pass (no critical), bundle/perf budgets, load test at 10× current, source count ≥ 40 |
| **P3 Scale & optional spend** | 100→10k sources partitioning/queues, hybrid search/embeddings (if approved), webhooks at scale, paid AI/API only with Humza estimate+approval | P2 gates + spend decision | Cost model & scale triggers met, exit ramps documented, free-tier or approved spend |

Ticket ranges follow slices: A discovery/product, B ingestion/sources, C normalisation/search, D ranking/scoring, E agent API/handoff/feedback, F human UI, G scale/ops, H launch/fairness/legal. P0 contains only the P0 critical-path tickets; everything else is post-MVP depth.

## 11. Dependency sequencing with meme.humza.website epic PRJ-4169 (PRJ-5479)

- **Contract freeze point:** MemeBrief v1 + handoff schema (`schemas/meme-handoff.schema.json`, `contractVersion 1.0`) frozen at handoff PRJ-5456/5878; changes additive only (`1.x`) with versioning doc.
- **Mock handoff for meme dev:** `examples/meme-handoff.example.json` + `POST /api/v1/handoff` stub/persisted payload usable before live integration; deep link template `https://meme.humza.website/editor?handoff=<id>`.
- **Joint acceptance scenario:** HANDOFF_LIFECYCLE_SPEC §A11 transcript executed against staging by both repos; BiasLens side owns pick→claim→brief→handoff→feedback; meme site owns editor payload consumption→published post→`post.published` callback.
- **Timing:** contract freeze before meme editor work; joint test at least 1 week before public launch; shared dashboard IDs: `storyId→clusterId→briefId→claimId→handoffId→memeId/postUrl`.
- Dependency doc linked from both epics (this file + PRJ-4169 description/link), contract version pinned `1.0`.

## 12. Risk register (PRJ-5480)

| # | Risk | Likelihood | Impact | Mitigation | Owner | Trigger signal |
| --- | --- | --- | --- | --- | --- | --- |
| R1 | Upstream API quota/rate limit (Guardian/GDELT) | High | Medium | Keyless RSS first; graceful skip; backoff/circuit; 16+ feeds across domains | Operator | 429/error rate >10% per cycle |
| R2 | Source licence/ToS breach or takedown demand | Medium | High | Metadata-only, robots, ToS audit, right flags, no images; counsel review; takedown workflow | Humza | Complaint/takedown ticket |
| R3 | Bias scoring dispute / perceived bias | High | High | Explainable estimates + confidence, methodology/audit, corrections/appeals, neutrality reviewer | Humza | Public complaint / audit finding |
| R4 | Stale/failed ingestion (silent) | Medium | High | Freshness alarms, stale banner, synthetic checks, health dashboard, circuit breakers | Operator | `freshness.stale` or lag >60m |
| R5 | Agent abuse/spam/quota burn | Medium | Medium | Scoped hashed keys, quotas, rate limits, kill switches, sandbox guardrails | Operator | 429/quota spikes or pattern in logs |
| R6 | Cloudflare free-tier overage / outage | Medium | Medium | Cost guardrails, budget alerts, Cloudflare status monitor, static fallback/read cache, exit ramps | Operator | Usage ≥80% allowance / status incident |
| R7 | Legal/privacy (GDPR, DSAR, breach) | Low | High | Minimal data, privacy notice/data map, retention, DPIA, breach runbook (PRJ-6176/6177) | Humza | Data request/breach alert |
| R8 | Misinformation amplified via meme | Medium | High | Risk gates, election rules, fact-check sources, caption guardrails, takedown escalation | Operator | Safety report/election trigger |
| R9 | Copyright/headline copy complaint | Low | Medium | Short headline+link, attribution, no full text, takedown, legal contact | Humza | Copyright complaint |
| R10 | Duplicate/competing agents waste effort | Medium | Medium | Claims, cooldowns, orchestrator, queue visibility | Operator | Claim conflicts high / duplicate posts |
| R11 | Prompt injection via feed content | Medium | Medium | Metadata sanitisation, eval injection fixtures, no instructions executed from feeds | Operator | Eval regression / suspicious content |
| R12 | Single-maintainer bus factor / maintenance lapse | Medium | Medium | Runbooks, docs, ownership rota, health in weekly report | Humza | No updates >14 days |
| R13 | Paid AI spend creep | Low | Medium | $0 default, no paid keys, cost guardrails doc, approval workflow | Humza | Billing alert/new key |
| R14 | Webhook SSRF / secret leakage | Low | High | URL validation + DNS/redirect checks, hashed API keys, signing secrets once, never log secrets | Operator | Blocked URL events/secret scan |
| R15 | Source poisoning/fake feed | Low | High | Registry allowlist, HTTPS, content validation, quarantine, legal source review | Operator | Anomaly in source quality metrics |
| R16 | Cloudflare/D1 vendor lock-in or deprecation | Low | Medium | Pure TS core, D1 SQL portable, export/replay from raw archive, exit ramps | Operator | Pricing/feature change |

Top 5 risks (R2/R3/R4/R6/R8) have funded mitigation tickets: legal/ToS/takedown docs + source audit, bias methodology/audit/appeals, observability/alarms/synthetic checks, cost guardrails/monitoring, moderation/election rules/guardrails.

## 13. Source diversification and graceful degradation (PRJ-5481)

- **Tiers:** Tier 1 public broadcasters/public-service (BBC, Guardian, ABC AU, RNZ, NPR, Al Jazeera, Sky), Tier 2 commercial UK/India/US (Independent, Standard, Metro, ToI, Hindu, Indian Express), Tier 3 specialist/agency (WHO, UN News disabled, vertical/primary); minimum viable pool from free keyless sources alone ≥ **12 enabled feeds across ≥ 5 publishers, ≥ 3 regions, ≥ 2 ownership types**. Current enabled pool (26 feeds / 26 publishers) exceeds floor; never depend on a single key or paid API.
- **Degraded mode:** if < 60% feeds healthy or freshness lag > 60 min, `/api/v1/feed`, `/api/v1/health`, MCP `health_check`/`pick_for_meme` include `degraded: true` + `degradedReason` and UI shows stale banner; picks still served from last valid stories with freshness warning; fallback source ordering favours healthy tiers; if no fresh stories, `pick_for_meme` returns `NO_STORIES`/`UNSAFE_STORY` hints rather than old news.
- **Chaos test (simulation):** unit/integration test disables the top source (e.g., BBC) in registry/pipeline and asserts picks remain available and fresh from remaining sources, degraded flag surfaces when threshold crossed; covered by fixture test with BBC feed removed (source-independence test).

## 14. Maintenance burden budget and ownership rota (PRJ-5482)

- **Monthly maintenance budget:** ≤ **8 hours/month** (target 4 h) covering feed/source review (2 h), dependency/security patches (1 h), registry/legal checks (1 h), incident/uptime review (1 h), docs/ticket hygiene (1 h), eval/label refresh (2 h).
- **Ownership rota:** primary owner: Humza (operator) with delegated implementation agent `opencode` for ops/code; backup: next available trusted agent/Humza; escalation path via Projects tickets; each area has runbook owner (ingestion/ops/moderation/legal).
- **Rituals:** monthly dependency/source/licence review (first Monday), monthly cost/quota review, quarterly access/secret rotation review; weekly report flags **maintenance lapse** if no maintenance activity logged in >14 days or health checks red; sunset criteria reviewed at 90-day gate (§15).
- **Lapse signal:** if owner unavailable >7 days, degraded mode + docs allow a substitute agent to run `synthetic:checks`/kill switches; health check appears in decision digest if maintenance lapses.

## 15. Sunset/archive plan if successor fails metrics (PRJ-5484)

- **Triggers (reviewed at 90-day gate):** north star < 3 posted memes/week for 4 consecutive weeks despite working feeds; OR freshness p95 > 2 h / uptime < 95% for 30 days unresolved; OR critical legal/safety incident with no viable fix; OR Humza decides to stop.
- **Sunset steps:** announce deprecation ≥ **60 days** before shutdown (MCP/REST `Sunset`/`Deprecation` headers + docs banner + notify key owners); export datasets (public stories/clusters/sources JSON + operator archive of feedback/claims with no secrets); keep static archive/reader read-only or tombstone page explaining successor; disable ingest, then revoke keys/webhooks after notice; archive repo tag `sunset-YYYY-MM-DD` and preserve docs/ADRs; final data export verified (counts/checksums) and stored; 90-day gate documents decision and lessons.
- **Rollback of sunset:** if conditions recover before cutover, revert kill switches and resume (no data loss before purge retention date).

## 16. Decision deadlines and default rule (PRJ-5407)

Decision log (`docs/product/OPEN_DECISIONS.md` + ADR 0005) tracks every open decision with: owner (Humza), decide-by date (default **3 business days** from posting, or before the dependent ticket enters build), recommended default, and escalation path (contented bold item in weekly digest). **Rule:** if the deadline passes without a choice, proceed with the documented recommended default and record "auto-adopted default on <date>" in the decision log/ADR; any spent-money/legal/credential decision never auto-adopts spend (stays deferred). Example: 10-decision batch posted 2026-12-28, approved same day ("Yes to all") recorded in ADR 0005; future decisions follow this rule.

## 17. Build-vs-buy: news aggregation APIs (PRJ-5405)

| Option | Cost per 1k headlines | Latency | Licence/rights for agent+meme use | Rate limits | Verdict |
| --- | --- | --- | --- | --- | --- |
| **Direct RSS/Atom + GDELT + Guardian (chosen)** | **$0** (free tiers/keys optional) | 10–30 min poll, near-realtime RSS | Public feeds: headline+link+short excerpt with attribution; rights per feed; no images | Publisher feed polite rate (~1 req/feed/10–30 min) | **Chosen**: free, metadata-only, resilient across 26 feeds; no vendor lock |
| NewsAPI.org / NewsCatcher / Mediastack | $0 dev tier (100–500 req/day) → $30–$150+/mo | <5–15 min | Developer tier often non-commercial/production limits; redistribution of headlines restricted | 100–1000 req/day | Reject v1: cost + licence limits; optional later if Humza approves spend |
| Guardian Content API | Free key tier (5k calls/day) | near-realtime | Guardian terms allow metadata/headline with attribution; no image reuse | 5k/day key | Optional enhancement (adapter shipped, skipped without key) |
| GDELT DOC API | Free | ~15 min | Open metadata links | Aggressive throttling (429 observed) | Included as supplementary discovery |
| Google News RSS/scraping | Free but against ToS for scraping | — | Google News terms restrict scraping/redistribution | — | Reject: ToS risk |
| Paid wire APIs (AP/Reuters etc.) | $$$ per month | realtime | Licensed but costly | quota | Deferred until funded/licensed; not v1 $0 |

Decision: direct keyless feeds + optional free Guardian key; free-tier fit met, no spend. Revisit only with cost estimate + Humza approval.

## 18. Brand/naming shortlist and availability (PRJ-5408, PRJ-5409)

Candidates scored 1–5 (memorability, agent-tool name, domain/handle fit, tone with meme site):

| Name | Memorable | Tool name | Fit/tone | Availability check (2026-12-28) | Total |
| --- | --- | --- | --- | --- | --- |
| **BiasLens** (chosen) | 5 | 5 | 5 | Domain `biaslens.humza.website` live (subdomain owned); GitHub `Hum2a/BiasLens` owned; legacy brand salvage per ADR 0004/0005; no purchase needed | **15** |
| FramingWire | 4 | 4 | 4 | .com/.app likely registered (check at registrar; premium/purchase required); GitHub name check needed | 12 |
| HeadlineSpectrum | 3 | 3 | 4 | long; .com likely registered; price unknown | 10 |
| PressPrism | 4 | 3 | 4 | .com maybe registered; GitHub maybe taken; not purchased | 11 |
| TheBriefEngine | 3 | 4 | 3 | generic; conflicts likely | 10 |

**Availability checks:** only BiasLens is actually owned/used (`https://biaslens.humza.website` live, `Hum2a/BiasLens` repo, legal contact biaslens@humza.website); no other domains, repos or social handles were purchased (no spend without Humza). Alternatives recorded as unneeded because Humza chose keep-BiasLens (ADR 0005). Social handles: distribution is via existing `@unsolicited.lore.drops` channel, so no new handle purchase. If revisited, re-run availability/prices before purchase.

## 19. Old URL map and redirect/SEO plan (PRJ-5413)

Legacy site was Next.js/Python/Firebase and is archived at tag `legacy-2025-archive`/branch `archive/legacy-python-firebase`; legacy deployment was retired per ADR 0005, so redirects only apply if old domain/DNS remains under Humza's control. Plan (executed at any old-domain cutover; not yet applied):

| Legacy path (old BiasLens) | New destination | Action |
| --- | --- | --- |
| `/` (home feed) | `https://biaslens.humza.website/` | 301 |
| `/bias/:outlet` or `/outlet/:slug` | `https://biaslens.humza.website/sources` (or `/?sourceId=<seed-id>` when mapped in `data/outlet-bias-seeds.json`) | 301 |
| `/article/:id` or `/story/:id` | `https://biaslens.humza.website/` + tombstone if unknown (no matching old data migrated) | 301 home or 410 tombstone |
| `/methodology`, `/about` | `/methodology` | 301 |
| `/api/*` (old) | `https://biaslens.humza.website/api/v1/*` docs `/api/v1/openapi.json` | 301/docs note (old API shapes not compatible) |
| Any other path | `/` | 301, log 404 source in Search Console if old domain retained |

SEO: new site canonical URLs, `robots.txt` (already served; sitemap endpoint follow-up), Open Graph card, structured metadata; no redirects from `biaslens.humza.website` itself (already canonical). Verification checklist at cutover: curl status codes for each rule, Search Console change-of-address if old domain active, no redirect loops, legacy archived reference candidate.

## 20. Canonical topic taxonomy and source mapping (PRJ-5416)

Canonical topics (v1, aligned to meme niches and ranking half-lives): **politics, world, business (money), tech, science, sport, culture (celebrity/entertainment), weird, general**; optional sub-tags (`celebrity`, `money`, `gaming`, `health`) map to parent topics for ranking. Keywords live in `TOPIC_TAXONOMY` (`packages/shared/src/rubrics.ts`): politics, world, business, tech, science, sport, culture, weird + fallback general. Meme-niche aliases: `money → business`, `celebrity/entertainment → culture`, `gaming/anime → culture`, `local/council → politics or general depending on context` (kept general unless policy keyword). Source section mapping rules: RSS `<category>` terms/URL section slugs matched case-insensitively to canonical topics via keyword table per feed/publisher; multi-topic allowed up to 3; unmapped categories fall back to **`general`** and are logged (`topic_unmapped` count in ingestion summary/source health) for mapping updates. Mapping table per enabled source documents slugs (e.g., BBC `/news/world`→world, `/news/technology`→tech, `/news/entertainment-arts`→culture; Guardian `/world`/`/uk-news`→world/politics; ESPN/sport→sport; etc.). Implementation in pipeline uses `TOPIC_TAXONOMY` classification on headline/excerpt + feed category mapping; unmapped-counter hook noted in health metrics.

## 21. Comparable tools survey (PRJ-5428)

Dated 2026-12-28 (public product pages/knowledge; no paid account used):

| Tool | Freshness | Bias method | API/MCP | Price | Meme relevance | Borrow | Avoid |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Ground News** | Aggregates many outlets, near-real-time | Outlet bias ratings from advisors + blindspot/coverage comparison | Consumer app/web, limited API | Freemium/subscription | Low (news literacy, not meme workflow) | Side-by-side coverage comparison, blindspot framing, source diversity transparency (borrow via Deep dive + spread/confidence) | Opaque single outlet rating labels, paywall-first UX, no agent API |
| **AllSides** | Daily/curated | Editorial + community + third-party bias ratings; media bias chart | Web only | Free/ads | Low | Multiple rating sources with disagreement display, balanced headline comparison | Single-score presentation without confidence/uncertainty |
| **NewsAPI / NewsCatcher** | Minutes | None | REST API | Free dev tier/$ paid | None | Simple query API, source filters, pagination/cursor | Paid production tiers, licensing limits for redistribution, no clustering/explainability |
| **Google News RSS** | Minutes | None | RSS only | Free | None | Feed breadth, headline conventions | Scraping/ToS restrictions; opaque ranking |
| **GDELT** | ~15 min | Tone/theme metadata | Free DOC/GEO API | Free | Low | Global discovery, free metadata | Rate limits/429, noisy tone signals |
| **Know Your Meme / Google Trends / meme trackers** | Real-time trends | None | Web/scrape limits | Free/paid | High (meme formats, trend velocity) | Trend velocity/format taxonomy ideas, fandom relevance cues | Scraping limits, rights issues for meme templates/images |
| **Reddit/Twitter trending** | Real-time | Community bias | Rate-limited/paid APIs | Varies | High | Could inform later trend signals | API costs/ToS, low news reliability, personal-data risk |

Differentiation statement (updated PRD): BiasLens is the only **agent-first, explainable, metadata-only headline engine with interview-free MCP pick→claim→brief→handoff and meme-native scoring** (memeability, absurdity, fandom, risk) at $0; borrow side-by-side coverage + transparent confidence/spread from Ground News/AllSides, simple API/pagination from NewsAPI, free breadth from GDELT/RSS; avoid opaque paywalls, unverifiable single bias scores, paid API lock-in and scraping/ToS risks.
