# Privacy-respecting analytics — decision and event taxonomy

- **Ticket:** PRJ-6123 (supports PRJ-6172, 6206)
- **Status:** v1 decision, 2026-12-28

## Decision

- **No third-party analytics, no advertising pixels, no cross-site tracking, no fingerprinting, no cookies for analytics** in v1.
- Prefer **aggregate, cookieless edge metrics** already available from Cloudflare (request counts/status classes, cache hit ratios) and first-party server-side counters with **no identifiers** (e.g., daily counts of MCP tool names, preset names, captions validated, blocked/risk story picks). These are operational metrics, not user tracking.
- If product analytics is later needed: use privacy-preserving, aggregate-only, IP-truncated/cookieless option (e.g. self-hosted or Cloudflare Web Analytics) with a documented PECR/GDPR review and no personal profiles. No user IDs, no session replay, no political-interest inference.

## Event taxonomy (aggregate counters only)

| Event | Dimensions (non-personal) | Storage |
| --- | --- | --- |
| `feed_view` | preset, route, coarse referrer type (internal/external/none) | aggregate daily count only |
| `story_open` | cluster topic (controlled taxonomy), lifecycle | aggregate daily count |
| `compare_open` | member count bucket (2, 3-5, 6+) | aggregate daily count |
| `meme_brief_open` | preset, risk tier bucket | aggregate daily count |
| `handoff_created` | preset, format | aggregate daily count |
| `mcp_tool_call` | tool name, mode (compact/full), error code class | aggregate daily count (agent alias not exported to analytics) |
| `caption_blocked` | violation code class | aggregate daily count |
| `pick_blocked_unsafe` | risk tier | aggregate daily count |

**Never collected:** IP addresses in app analytics, precise location, device fingerprints, email/name, political opinions, browsing history across sites, raw query text in analytics, API keys, ad IDs.

## Implementation status

- v1 ships no analytics script in reader UI (`apps/web/index.html` has no trackers; local storage only for preferences/saved/hidden).
- Server-side aggregate counters can be added to `daily_usage`/D1 rollups fast-follow; Cloudflare dashboard provides edge request metrics now.
- Privacy notice + PECR position: `docs/legal/PRIVACY_NOTICE.md` (necessary local storage only, no consent banner needed; new non-essential analytics would require consent).

## Privacy-preserving event taxonomy (`privacy-analytics-v1`, PRJ-6206)

- **Code:** `packages/shared/src/analytics.ts` (`ANALYTICS_TAXONOMY`, `AnalyticsEventSchema`, `validateAnalyticsEvent`, `aggregateAnalyticsEvents`); admin endpoints `GET /api/v1/admin/analytics/taxonomy` and `POST /api/v1/admin/analytics/aggregate` (admin scope).
- **Consent gating:** every event requires `consent: true`; events without it are rejected. No analytics runs for users who have not consented (v1 UI sends none).
- **Allowlisted events:** `page_view`, `feed_item_impression`, `story_open`, `search_submitted`, `compare_view`, `meme_brief_view`, `handoff_created`, `claim_created`, `feedback_submitted`, `caption_validated`, `source_directory_view`, `status_page_view`.
- **Allowlisted props only (coarse enums, no free text):** `route` (fixed route templates), `surface` (`web|api|mcp`), `outcome` (`ok|empty|error|blocked`), `durationBucket` (`<1s|1-3s|3-10s|>10s`), `viewport` (`mobile|tablet|desktop`); props are additionally restricted per event. Unknown props are rejected.
- **Explicitly forbidden (rejected if present anywhere in an event):** bias/lean/political/party/vote/ideology/religion/ethnicity/race/gender/sexual/health/union fields, emails, names, IPs, user/device/session ids, cookies, query text, notes, headlines, titles, URLs, handles, locations, postcodes, age. There are no political-profile fields and no persistent identifiers.
- **Aggregation only (k-anonymity):** dashboards consume `aggregateAnalyticsEvents` output — count groups per event/prop; any cell with fewer than **5** events (`ANALYTICS_MIN_AGGREGATE_COUNT`) is suppressed (`count: null, suppressed: true`). Raw events are never returned from the aggregate endpoint and are not stored by it; the endpoint rejects forbidden/invalid events with violation reasons (count + sample) and only aggregates accepted events.
- **Retention:** analytics retention is **30 days** (`ANALYTICS_RETENTION_DAYS`); aggregate responses include `retentionCutoff` computed from now.
- **Tests:** validation accepts only allowlisted events/props with consent, rejects political-profile / identifier / free-text fields, aggregate suppresses cells under 5 while keeping larger cells, retention cutoff is 30 days, and API endpoints enforce admin scope.

