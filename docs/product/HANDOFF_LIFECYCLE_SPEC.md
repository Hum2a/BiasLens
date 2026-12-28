# Handoff, feedback and story/source lifecycle specification

- **Tickets:** PRJ-5457, PRJ-5458, PRJ-5459, PRJ-5460, PRJ-5461, PRJ-5462, PRJ-5463, PRJ-5464, PRJ-5465, PRJ-5466, PRJ-5467, PRJ-5445, PRJ-5447, PRJ-5449, PRJ-5450, PRJ-5452, PRJ-5453, PRJ-5454, PRJ-5455
- **Status:** v1, 2026-12-28 · complements [HANDOFF_CONTRACT.md](../architecture/HANDOFF_CONTRACT.md), [SAFETY_LIFECYCLE.md](../architecture/SAFETY_LIFECYCLE.md), [PRD.md](PRD.md)

## A. Handoff contract details

### A1. Angle and format suggestions (PRJ-5457)

`MemeBrief.angles` always carries 2–3 non-binding seeds (agent may ignore them, choose another angle, or use the brief's `angles[].id` for feedback) and `suggestedFormats` maps angles to formats (reaction-caption, two-panel-pov, headline-remix, chart/table, long-description lore). Each angle has `id`, `label`, `description`, `safety` (`safe` | `caution` | `satire`). Generator rules in `packages/core/src/brief.ts`: `contrast` when multi-outlet, `deadpan` when absurdity ≥ 40 or weird topic, `lore` when fandom ≥ 30, `relatable` when relatability ≥ 40, `wholesome` when positivity ≥ 30 and risk < 30, fallback `headline-remix`. Rationale is expressed in `description` + brief `explanation`/`facts`.

Five example story types (all fictional):

| Story type | Example cluster | Angle seeds (rationale) | Formats |
| --- | --- | --- | --- |
| Weird/local | Village elects cat as honorary mayor; outlets split on "silly" vs "civic duty" | `contrast` (framing gap), `deadpan` (absurd official tone), `relatable` (local council life) | headline-remix, two-panel-pov, reaction-caption |
| Politics | Budget update; left/right outlets emphasise different winners/losers | `contrast` (same facts, different emphasis), `deadpan` (procedural absurdity) | two-panel-pov, headline-remix, chart |
| Fandom/lore | Anime studio confirms sequel season after record finale | `lore` (deep-cut fandom reference), `relatable` (fan wait), `wholesome` (celebration if risk low) | long-description lore, reaction-caption, two-panel-pov |
| Tech/science | Study on urban heat found in multiple outlets | `contrast` (headline certainty vs caveat), `relatable` (hot commute), `deadpan` (headline hedging) | chart/table, headline-remix |
| Sport | Team wins final after controversial call | `contrast` (outlet fan lean), `deadpan` (pundit overreaction), `relatable` (fan emotions) | reaction-caption, two-panel-pov |

### A2. Pick-to-meme SLA and freshness at publish time (PRJ-5458)

| Stage | Target | Enforcement |
| --- | --- | --- |
| Pick → claim | ≤ 30 s (agent tool time ≤ 5 s) | `claimHint` in pick response; claim TTL default 30 min |
| Claim → publish (breaking) | ≤ 15 min | stale warning at publish; recheck `get_story` before posting |
| Claim → publish (politics/world/business/sport/tech/culture) | ≤ 30 min | revalidation check: story still active, lifecycle not takedown/archived, publishedAt age within topic window |
| Claim → publish (evergreen/lore/weird) | ≤ 2 h (claim max TTL 4 h) | revalidation check; softer warning |
| Hard stale | > topic max or claim expired | agent must re-pick; `publishCheck` returns `STALE_STORY` warning to operator |

**Revalidation before publish:** call `get_story(id)` (or brief refresh); verify `lifecycle` is active/breaking/developing, `fetchedAt` within 2× poll interval, no takedown/correction flag, and (if risky) `allowRisky` + human approval recorded. The meme site/agent records `postedAt` via feedback; if `postedAt - publishedAt` exceeds the SLA window it shows a stale warning to the operator/agent (not silently blocked unless lifecycle is takedown/quarantined). Operator can override with a note in feedback/audit.

### A3. Attribution and link-back in meme captions (PRJ-5459)

Credit templates (ready-to-paste `attributionLine` in brief; caption must stay free of personal names):
- Default: `Headline via <SourceName> — <canonical URL>`
- Short (image overlay): `via <SourceName>` + link in bio/first comment where the platform allows.
- Multi-outlet contrast: `Headlines via <Source A>, <Source B> — full links in comments` with each outlet credited in-panel when space permits.
- Platform rules: link-back in caption where allowed, otherwise first comment/bio/description; never hide source on quote-style memes; preserve exact headline wording and attribution metadata; store `sourceCredit`/`attributionLine` in handoff payload (schema requires both, min length 1). `attribution` is present on every story payload and `rights.attributionText` in `get_story`/brief.

### A4. Duplicate-meme prevention across accounts (PRJ-5460)

- **Used-story registry:** claims are global per story (`uq_claims_active_story`), `submit_feedback` with outcome posted converts the claim, `post.published` events are globally visible to operators; pick excludes active claims and can exclude recently-used stories via `excludeStoryIds`/recent feedback.
- **Near-duplicate cluster check:** exclude all cluster member story ids when story used; story `duplicateOf` links and cluster `articleIds` collapse same-event items; same cluster cannot be claimed twice concurrently.
- **Cooldown values (v1 defaults, operator tunable):** same story: 24 h global cooldown after posted; same entity/topic: 6 h soft cooldown per account (default; 2 h for breaking big story with operator override); same angle/format within same cluster: 12 h. Override path: `admin` key or explicit operator note in feedback (`note`), plus `allowRisky`-style flag for breaking exceptions; overrides are audit-logged. Automated fingerprint registry (PRJ-5872) stores angle/format fingerprints and rejects near-identical captions; v1 relies on claims + feedback + cooldowns.

### A5. Rejection reason taxonomy (PRJ-5461)

`submit_feedback` / `report_story_issue` `reasonCode` enum (in MCP schema): `stale`, `dud` (not funny/weak), `risky`/`unsafe` (too sensitive), `duplicate` (already done), `wrong_facts` (factual doubt), `great` (positive), `other`. One-call rejection: `MCP report_story_issue` or `submit_feedback` with `outcome: "rejected"`. Demotion rules (applied in ranking/feedback review): `stale`/`wrong_facts`/`unsafe` demote story and flag source/topic for review; `duplicate` excludes similar cluster from repeat picks; `dud` lowers memeability confidence for similar cues; `risky` raises review flag; reasons are aggregated in feedback summary/review reports.

### A6. Long-description lore mode payload (PRJ-5462)

Variant of brief for `@unsolicited.lore.drops` long captions:
- `lore: { timeline: [{date, event, sourceIds, citation}], keyQuotes: [{text ≤ 200 chars, sourceId, url, licensed: boolean}], entityBackground: [{entity, summary ≤ 280 chars, sourceIds}], relatedPriorStories: [{storyId, headline, url, relation}] }`.
- Field-level licensing: `keyQuotes` only populated when rights/licence allow quote use (`licenceStatus` not `metadata_only`/`unknown`, excerpt within `excerptLimit`); otherwise empty array + note. Timeline events must cite member story ids/URLs; no invented background. Personal names excluded from automated captions; entities may be public institutions/franchises. All fields additive under `contractVersion 1.x`.

### A7. Image and visual asset handoff rules (PRJ-5463)

- Rights flags per asset: `imageRights` ∈ `none|unknown|licensed|cc0|owned|generated`; `allowedAssetSources` limited to `original|cc0|licensed|owned|generated` (schema enforced).
- Default guidance: generate original visuals (text cards, charts, original drawings) or use owned/CC0/licensed assets; payload **never** includes an unlicensed publisher image URL as a usable asset (no thumbnails/hotlinks from articles).
- Entity likeness notes: no real-person likeness without consent/licence; public figures in satire follow policy (PRJ-6186), no synthetic impersonation; brands/logos only as factual attribution or licensed.
- Banned sources list: unknown-rights image sites, scraped social images, paywalled/wire photos unless licensed. `rights.imageRights === "none"` on a story means brief offers text-only/original-generated formats only.

### A8. Handoff failure modes and fallbacks (PRJ-5464)

| Failure | Agent-visible error / signal | Fallback / retry guidance |
| --- | --- | --- |
| API down/5xx | `503` problem+json `retryable: true` + `Retry-After` | Queue-and-retry with exponential backoff; use cached last feed snapshot/read-only UI |
| Claim conflict | `409 CLAIM_CONFLICT` | Exclude story/cluster, pick another (or `claim_batch` partial results) |
| Claim expired (mid-build) | `409 CLAIM_NOT_ACTIVE` on handoff/heartbeat; list shows expired | Re-claim if still active/unclaimed; refresh brief; don't reuse stale payload |
| Story gone/takedown | `404 NOT_FOUND` / `410` style `GONE` on brief/handoff | Discard; re-pick; operator sees moderation event |
| Unsafe story | `422 UNSAFE_STORY` (`allowRisky` required or never returned ≥85) | Pick another safe story |
| Handoff/brief failed or meme site unavailable | local validation error; external link down | Manual headline/URL entry page on meme.humza.website (`/editor?headline=…&url=…&source=…`) using brief text; queue-and-retry |
| Rate limited / quota | `429 RATE_LIMITED` + `Retry-After`; `DAILY_QUOTA` | Backoff; wait for UTC reset; reuse existing claim |
| Webhook delayed | event replay via `/api/v1/events?since=` | Catch-up cursor; dedupe by event id |
| Missing/old timestamp | null `publishedAt` + "time unknown" | Treat as non-breaking; re-check source before using |

Cached top-picks fallback: last good feed/`GET /api/v1/feed` snapshot in UI/local cache; never invent fallback stories.

### A9. A/B and performance feedback from published memes (PRJ-5465)

- Internal tagging: `post.published` event + feedback `postedUrl` and handoff `handoffId`/`briefId` give per-meme lineage; optional UTM/`utm_source=biaslens` on internal/owned links only where the platform allows; no tracking of private users.
- v1 manual import acceptable: operator/agent includes performance numbers in `submit_feedback` note or periodic CSV/JSON import mapped by `postedUrl`/`postedAt`; automated platform analytics only via official APIs/terms-compliant export (no scraping).
- Reports: performance-per-story (formats, angles used/ignored, posted time vs story age), A/B by angle/format/preset, privacy/platform-terms check documented before enabling any automated import; no personal data stored beyond public post URL/metrics.
- Weekly/monthly ritual: review top/bottom quartile with feedback summary; feed adjustments go through ranking changelog + eval set refresh, not silent tuning.

### A10. Operator approval gate: auto vs review (PRJ-5466)

Default matrix (Humza sets per-account defaults; sensitive flags always review):
- **Auto (post without operator pre-approval):** preset `safe-viral`/`wholesome`/`meme-hunt` picks with risk < 60, no safety flags, account trusted default, caption guardrails pass, non-sensitive topic.
- **Batch-review:** risk 60–84 (requires `allowRisky` + human approval), sensitive-but-not-blocked topics (elections, tragedy, crime, health claims), new/untrusted account, first posts after policy change; operator approves/rejects batch once daily.
- **Always-review:** risk ≥ 85 (never auto-returned), election misinformation/civic-sensitive flags, active emergency/tragedy, flagged repeat-offender account, synthetic/likeness content, any legal/complaint hold.
- Escalation: operator can lock any account to always-review; override recorded in audit; runbook in `docs/ops/MODERATION_RUNBOOK.md`.

### A11. End-to-end handoff acceptance scenario (PRJ-5467)

Automated transcript (mirrors `apps/api/test/api.test.ts` "pick → claim → brief → feedback" and MCP tests; synthetic checks cover production):

1. Agent calls `pick_for_meme {"preset":"meme-hunt"}` → 200 `{story, cluster, brief, ranking, claimHint}`; brief has `contractVersion 1.0`, `attributionLine`, `angles`, `facts` with citations, `rights.imageRights`.
2. Agent calls `claim_story {"id":"<story.id>","intent":"meme"}` → 200 `claimId`, `expiresAt` (~30 min); story show as claimed to others (`409 CLAIM_CONFLICT`).
3. Agent optionally calls `meme_brief`/uses brief; validates caption via `validate_caption` (personal names blocked).
4. Agent handoff `POST /api/v1/handoff` (or deepLink) → 200 `handoffId`, persisted payload, expiry ≤ 6 h; emits `meme.completed` webhook.
5. Agent posts and calls `submit_feedback {"storyId","claimId","reasonCode":"great","outcome":"posted","postedUrl":"https://…","angleId":"contrast","angleOutcome":"used","briefVersion":"1.0.0"}` → 200, claim `converted`, `post.published` event emitted, feedback summary updated.
6. Assertions at each step: payload schema valid, rights/risk fields present, no personal names in captions, claim state visible to other agent, replayable events share IDs, logs contain no secrets. Run against staging/local + `npm run synthetic:checks -- --base …` before launch.

## B. Story and source lifecycle

### B1. Ingestion-to-available SLA and validation gate (PRJ-5445)

- Poll cadence 10–30 min per feed priority; SLA: 95% of feed items available within 30 min of publication (target p95 < 30 min, max 60 min before stale warning).
- Validation gate before `available`: title non-empty after sanitise (≤500), URL http/https canonical (≤2000), excerpt capped per feed rights (≤280 or ≤160 paywall/meta-only), title length/sanity, timestamp parse/sanity window (1990..now+2d) and timezone normalisation, language detection/allow `en` v1 default, duplicate URL/dedupe key, source/feed registered and enabled with legal rights. Rejection reasons logged per source and counted in source health (`normalizationRejected`/fetch attempt stats).
- Staging validation: fixtures/contract tests per enabled feed; live smoke before enabling; promotion requires registry ToS/robots check.

### B2. Story expiry and archive policy (PRJ-5447)

| Topic | Half-life (hours) | Archive after last update | Notes |
| --- | --- | --- | --- |
| Breaking | 6 | 48 h | lifecycle breaking → settling; exclude from default lists |
| Politics/World/Business/Sport | 12 | 7 days | breaking news cycle |
| Tech/Science/Culture | 18 | 7 days | |
| Weird/Evergreen | 18–48 | 14 days | resurfacing allowed if new cluster event |
| Lore/fandom | 24 | 30 days | archive aggregates |

Expiry mechanics: `freshness` decays by topic half-life; clusters move `breaking → developing → settled → archived`; archived/expired stories are **excluded from default feed/pick/search lists** (rankClusters already skips archived unless explicitly filtered) and **retrievable by id** for provenance. Used stories linked to memes leave a tombstone (storyId/clusterId, headline, URL, timestamp, meme/post references, no full text) so feedback/audit remains valid; raw payloads follow retention policy (`docs/legal/RETENTION_POLICY.md`).

### B3. Used/rejected feedback loop (PRJ-5449)

Flow: post/reject → `submit_feedback` (outcome posted/draft/rejected, reason taxonomy, optional postedUrl/angle fields) → claim converted, feedback row stored → events (`post.published`) + admin feedback summary → periodic (monthly) weight/calibration review → eval set / ranking changelog + preset version bump. Data flow: agent → `/api/v1/feedback` → `feedback` table → feedback summary/reports → eval datasets (`fixtures/evals/`) → ranking changes gated by changelog/rollback. Monthly ritual: review acceptance rates by angle/brief version, top rejection reasons, duds/stale/risky by source/topic, adjust demotion rules/weights only via versioned preset + changelog (`PRJ-5966`).

### B4. Story correction/update handling (PRJ-5450)

- Material update examples: headline corrected/retracted, key facts changed (death toll, vote result, charges dropped), major new development (settled → developing/breaking), takedown/quarantine; minor typo/copy edits non-material.
- Mechanics: story keeps stable id + `version`/`updatedAt`/`revisionHistory` (version rows with prior headline/excerpt/lifecycle + reason/source); cluster recompute; material changes bump `version`, set correction/update flag, emit `story.updated` event (catalogue), notify agents holding active claims (`claim.expiring` style nudge/claim update flag) and UI badge; `get_story` shows version history (`versions[]`), latest first. Takedown still hard-removes from lists; claims expired/released; audit event stored.
- v1 current: stories carry `lifecycle`, `fetchedAt`, cluster lifecycle; version history field is specified here for the developing-story follow-up (PRJ-5450 schema migration) without breaking v1 contracts.

### B5. Source health lifecycle (PRJ-5452)

States: `healthy` (success rate ≥ 95%, errors < 3 consecutive, latency p95 < 5 s, within quota) → `degraded` (success 80–95%, ≥3 consecutive failures, or latency p95 > 10 s, or robots/ToS warning) → `quarantined` (auto after ≥10 consecutive failures or 50% error rate over last 10 attempts, robots_disallowed, schema/security error such as XXE attempt, suspected poisoning, licence expiry) → `retired` (operator decision after 30 days quarantined or source ceases publication).
- Auto-quarantine pauses fetching for that feed (source health `lastStatus`, `consecutiveFailures`); operator re-enable via registry/admin review after fix; alerts to ops log/operator (threshold hooks in `docs/ops/OBSERVABILITY.md`); UI Source health shows states; test: contract/live smoke.

### B6. Backfill policy for new sources and outages (PRJ-5453)

- New source backfill max window: RSS/Atom 48 h or feed length cap (50 items), GDELT/Guardian API 7 days via time filters, sitemap news 48 h; never backfill beyond max to avoid stale floods.
- Backfilled items marked `provenance: "backfill"` + `backfillReason` (`new_source` | `outage_recovery`), `excludedFromBreaking: true` (not eligible for breaking/alerts/top fresh lists; freshness scored from original publishedAt).
- Outage recovery: on feed resume, fetch current feed only; backfill optional up to 24 h for priority 1-2 feeds if API supports it; missing coverage noted in run summary/audit; max request budget per run respected.

### B7. Audit trail for lifecycle transitions (PRJ-5454)

Append-only `audit_events` table (`id`, `at`, `actorType: agent|human|system`, `actorId`, `entityType: story|cluster|source|claim|moderation|key`, `entityId`, `action`, `reason`, `priorState`, `newState`, `metadata_json`, `requestId`). Written on lifecycle transitions (cluster status, archive/takedown/quarantine/restore, source health/registry changes, claim states, key issue/rotate/revoke, preset kill switch, webhooks replay). Read API examples (admin): `GET /api/v1/admin/audit?entityType=story&entityId=cl_…&order=asc` (story history), `GET /api/v1/admin/audit?actorType=agent&actorId=meme-agent&since=<ISO>` (agent picks today), `GET /api/v1/admin/audit?entityType=source&entityId=bbc-news`; append-only (no update/delete), retention aligns privacy/audit policy, export CSV/JSON for operator. Current D1 has `audit_events` + moderation events; this spec defines the complete action vocabulary and query surface.

### B8. Lifecycle metrics and funnel dashboard (PRJ-5455)

Funnel counts per source/topic/window: `fetched` (raw items) → `validated/available` (stories) → `clustered` → `ranked/visible` → `picked` → `claimed` → `handed off` → `posted/used`, plus rejected counts by reason. Derived metrics: validation pass rate, dedupe/cluster compression ratio, pick conversion (`pick→claim`), handoff conversion (`claim→posted`), median dwell time per state (fetched→available, available→pick, claim→posted), stale rate, rejection rate by reason/source/topic. Dashboard spec: `/api/v1/health/pipeline` + Insights view; every metric defined against lifecycle states (`ingested`, `active`, `breaking`, `developing`, `settled`, `archived`, `takedown`, `quarantined`) and filterable by day/source/topic; no personal data. Current v1 health endpoint exposes counts + ingestion run stats; funnel extension follows this spec.
