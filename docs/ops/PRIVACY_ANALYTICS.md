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
