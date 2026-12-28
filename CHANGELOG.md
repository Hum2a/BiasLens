# Changelog

All notable changes to BiasLens (new build) are documented here. Format loosely follows Keep a Changelog; versions follow API path `/v1` and contract versions (`MemeBrief 1.0`, `scores-v1`, `presets-v1`, `lean-v1`).

## [1.0.0] — 2026-12-28

### Added
- New-build repository foundation, archive tag `legacy-2025-archive`, archived legacy Python/Firebase code (ADR 0001–0004).
- Shared Zod/JSON Schema contracts, rubrics/presets/lexicons, caption and neutral-voice guardrails, source registry seed + outlet-bias seeds.
- Pure core pipeline: canonical URL, SHA-256/SimHash dedupe, online clustering, deterministic explainable scoring (bias/virality/memeability/freshness/risk/sensationalism), preset ranking with explanations, MemeBrief v1 builder, evals harness.
- Ingestion: SafeFetcher (SSRF/redirect/timeout/size/content-type/retry/circuit/rate limit), robots.txt manager, RSS/Atom parser with XXE rejection, GDELT DOC and Guardian Content API adapters, registry validation/licence expiry checks, offline fixtures + live smoke.
- API Worker (Hono): REST parity + MCP JSON-RPC (pick_for_meme, search_stories, get_story, rank_stories, meme_brief, claim_story/reserve_story, release_story, heartbeat_claim, list_my_claims, submit_feedback, report_story_issue, health_check), scoped hashed API keys, atomic claims + TTL, idempotency, problem+json errors, rate limiting, kill switches, OpenAPI 3.1, D1 schema + D1Store/MemoryStore.
- Reader UI (React + Vite): live river, compare coverage, bias spectrum, why-this-order, presets + custom weight sliders, filters, meme brief queue + context packet, onboarding, methodology hub, dark mode, skeleton/empty/error/stale states, accessible colour-blind-safe palette.
- Legal/ops docs: licensing posture, copyright, ToS, privacy notice/data map, retention, takedown workflow, misinformation/safety, AI transparency, election rules, methodology/FAQ/glossary, source audit, bot contact, observability/alerting, backup/DR, secrets, deployment, launch checklist; eval datasets + tests for clustering, bias anchors, meme safety, prompt injection, attribution, snapshots.

### Added after initial 1.0.0 merge (same day)
- CLI `@biaslens/cli` 1.0.0 (search/pick/rank/get/brief/claim/feedback/handoff/caption validate/completions; retry/backoff policy).
- TypeScript SDK `@biaslens/sdk` 1.0.0 (`BiasLensClient` with all REST methods, typed errors, retries/idempotency, `pickClaimAndBrief` helper) + `docs/api/SDK.md`, `docs/api/VERSIONING.md`.
- Source health dashboard (`/api/v1/sources/health`, UI view), pipeline metrics (`/api/v1/health/pipeline`), synthetic checks (`npm run synthetic:checks`).
- Ingestion formats & OPML (PRJ-5499, PRJ-5498, PRJ-5500, PRJ-5591, PRJ-5513, PRJ-5504): JSON Feed 1.0/1.1 parser (`kind: json`), RSS 1.0/RDF `dc:subject` support, Google News sitemap parser (`kind: sitemap`) + sitemap index helper, expanded HTML entity/markup cleaning before+after entity decode, gzip/deflate defensive decompression + charset detection (BOM/Content-Type/XML prolog/meta, windows-1252/iso-8859-1), OPML import/export library + `GET /api/v1/sources/opml` + `npm run opml` CLI helper.
- Reading queue, saved searches & saved-item alerts (PRJ-5993, PRJ-5985, PRJ-5997): saved view reading queue with persisted reorder, mark read/unread, progress ring + estimated minutes + resume next unread; named saved views reproducing exact filters/weights with alert preview/enable daily or weekly in-app reminders (off by default) + delete undo; opt-in saved-item change snapshots detecting new outlets, headline corrections and spectrum shifts (≥8 pts median / ≥15 spread) with batched digest and before→after diff.
- UI attribution/iconography/touch (PRJ-6005, PRJ-6011, PRJ-6019): shape+label attribution badges (Agent/Human/Human-verified/Imported) with legend in onboarding/footer/methodology and usage on river cards/brief/saved items; inline stroke-consistent SVG icon set with custom spectrum/cluster/memeability glyphs replacing emoji UI icons + methodology IconGallery; 44px coarse-pointer targets, sticky mobile thumb-zone nav and documented touch/reach audit (`docs/design/ICONS_AND_TOUCH.md`).
- Metrics/roadmap/risk/decisions doc: docs/product/METRICS_ROADMAP_RISK.md (north-star + freshness/ranking/adoption/cost/data-quality metrics, 30/60/90 targets, phased roadmap, PRJ-4169 dependency map, 16-risk register, source degradation + chaos plan, maintenance budget/rota, sunset plan, decision deadline rule, build-vs-buy table, naming/availability record, legacy URL redirect map, canonical topic taxonomy, competitor survey) + docs/ops/REPORT_TEMPLATE.md.
- Handoff/lifecycle specs: docs/product/HANDOFF_LIFECYCLE_SPEC.md covering angle/format seeds with 5 story-type examples, pick-to-meme SLA + revalidation, attribution templates, duplicate-meme cooldowns, rejection taxonomy/demotion, lore-mode payload, image rights rules, failure/fallback matrix, performance feedback, operator approval matrix, end-to-end acceptance transcript, ingestion validation gate/SLA, story expiry/archive/tombstones, feedback loop, correction/versioning, source health states, backfill policy, audit trail schema/queries and lifecycle funnel metrics.
- User/ergonomics/access specs & lean search list (PRJ-5419..5429): docs/product/USERS_AND_ERGONOMICS.md (personas reference, agent + operator journeys with timing budgets, failure-mode log, access/quota model, contention rules, trust + a11y checklists, onboarding prompt in README); compact `/api/v1/stories` list slimmed to fit <2k tokens for 10 stories while retaining trust fields + match explanations; ergonomics tests.
- Subscriptions & webhooks (PRJ-5906..5913): owner-scoped subscriptions CRUD with `subscriptions:write` scope, SSRF/URL validation + DNS-rebinding hook + challenge verification, HMAC-SHA256 signed deliveries with retries/backoff/dead-letter + replay, delivery log + test-event sender, 24h+ event replay via `/api/v1/events?since=<eventId>`, digest mode (hourly/daily top-N deduped with claim status at send), breaking-alert subscriptions (score+velocity threshold, once per cluster, cooldown cap), versioned event catalogue validated with Zod (`story.matched`, `claim.expiring`, `meme.completed`, `post.published`, test/digest/verification), migration 0004; docs `docs/api/WEBHOOKS.md`.
- Insights visualisations (PRJ-6022..6027): new Insights view with SVG charts + PNG export with caption: river pulse (24h timezone-aware stacked bars with mean/spike annotation), per-cluster spectrum distribution (outlet dots, median, IQR, confidence shading, dot links), topic coverage-vs-spectrum scatter with plain-English quadrants, loaded-language heatmap by source×topic with sparse hatching and drill-down examples, memeability-vs-spread opportunity chart with risk flags and click-to-queue; shared viz design system doc `docs/design/VIZ_SYSTEM.md`.
- Claims/feedback/ranking (PRJ-5875, PRJ-5902, PRJ-5966): stale-claim nudge at 75% TTL + grace early-release for unresponsive agents (heartbeat clears release; migration 0003 adds nudged_at/last_heartbeat_at); brief angle feedback (`angleId`, `angleOutcome` used/rejected, `rejectionReason`, `briefVersion`) + admin `GET /api/v1/admin/feedback/summary` acceptance rates by brief version/angle; in-app ranking changelog with before/after, dismissible banner and restorable previous profile (presets-v0).
- Expanded sources (Al Jazeera English, NPR, Sky News, BBC nations/regions) — 16 enabled feeds.
- ETag/304 caching, bulk `get_stories`/`claim_batch` endpoints, admin API key management endpoints.
- Reader live updates/pause/catch-up digest, density modes, quick actions, blind compare, caption angle picker, SEO/OG/RTL/keyboard nav.
- Scheduled cron ingestion with due-feed scheduler, D1 feed state/fetch attempts/ingestion runs, admin ingest trigger.
- Per-agent token-bucket rate limits (env-configurable, Retry-After), daily quotas for pick/claim/handoff (`daily_usage` migration 0002, resets UTC), API key rotation with overlap grace window (`POST /api/v1/admin/keys/:id/rotate`).
- Human review queue (`/api/v1/admin/review`) with clear/quarantine/takedown actions; TypeScript SDK; ETag/304 caching and bulk endpoints.

### Known gaps / fast-follow
- Cloudflare deployment/D1/R2 provisioning and nightly backup workflow need operator credentials (Humza).
- Domain, launch mode, legal contact and legacy key rotation are Humza decisions (OPEN_DECISIONS.md #1–#10).
- GDELT live smoke was rate-limited (429) from shared egress; fixture contract tests pass.
- Multi-source outlet ratings, human moderation queue/appeals, paid AI/embeddings, webhooks/CLI/monetisation are fast-follow.

## Changelog process (PRJ-6227)

- Every PR updates this file under `Unreleased` or the next release section.
- Breaking contract/API changes need a new version + migration note in `docs/api/AGENT_GUIDE.md` and `contractVersion` bump.
- Release tags `vX.Y.Z` on master; never rewrite master history.
