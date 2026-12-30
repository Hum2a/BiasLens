# Privacy notice (draft v1) and cookie/PECR position

- **Ticket:** PRJ-6171 (supports PRJ-6115, 6116, 6170, 6172)
- **Status:** Engineering draft 2026-12-28; not legal advice. Publish only after legal review and nominating privacy contact (Humza decision #6).

## Summary

BiasLens is a news-metadata reader and API/MCP service. **We do not create human user accounts, we do not run advertising trackers, and we do not build political-opinion profiles.** Ranking is non-personalised by default. We store public headline metadata and minimal technical records needed to run and protect the service.

## What we process

| Purpose | Data | Why | Retention |
| --- | --- | --- | --- |
| Serve pages/API | IP address, request metadata processed transiently at our edge provider (Cloudflare); request ID | Security, rate limiting, debugging | IP not stored in application DB; scrubbed logs 30 days |
| Authenticate agents | API key hash + prefix, agent alias, scopes, expiry | Prevent abuse, enforce permissions | Life of key + 90 days |
| Claims/feedback | Agent alias, story id, timestamps, optional posted URL/note | Prevent duplicate picks, quality metrics | Claims 180 days, feedback 365 days |
| News metadata | Headlines, URLs, excerpts ≤280 chars, public bylines, timestamps | Provide reader/API | Articles 180 days; raw archive 30 days; clusters/scores 365 days |
| Reader reports | Story, reason, optional note and appeal text. No name, email or IP address | Check and fix problems | 365 days |
| Legal/takedown | Notice details | Legal compliance | 2 years |

Full detail: [PRIVACY_DATA_MAP.md](PRIVACY_DATA_MAP.md), [RETENTION_POLICY.md](RETENTION_POLICY.md).

## Cookies and local storage (PECR)

- No advertising or analytics cookies. No third-party trackers.
- Necessary local storage in the reader UI only stores preferences on your device: colour theme (`biaslens_theme`) and onboarding-dismissed flag (`biaslens_onboarding_seen`). These are strictly necessary for requested UI preferences, not shared with anyone, and can be cleared in browser settings. No consent banner required for these under PECR; if non-essential analytics is added later, we will add prior consent.
- Your last 8 searches are kept in this browser (`biaslens_search_history`). You can clear them in the search window.
- Turning keyboard shortcuts off is remembered in this browser (`biaslens_shortcuts`).
- If you report a problem, your browser stores the tracking code and the headline (`biaslens_reports`) so you can see the outcome. You can remove them on the Saved page.
- Server/API uses no cookies; authentication uses explicit `Authorization: Bearer` headers, not cookies.

## If you are named in a headline

BiasLens shows headlines that outlets have published, so it can hold names of people in the news. A name reported at least three times by two outlets gets a page that groups that coverage. It describes the coverage, not the person, and we never guess at anyone's politics, health or beliefs. You can ask us to remove your page or a story.

## Your rights

Contact the privacy contact at `biaslens@humza.website`. You can request access, correction, erasure or portability, or object to processing based on legitimate interests. We respond within 1 month. You can complain to the ICO (UK) or your local supervisory authority.

## Processors

Listed in [PROCESSORS.md](PROCESSORS.md), with where they are and what they handle. No data is sold. We give notice there before adding one.

## Changes

Material changes posted with a changelog note; continued use after notice constitutes acceptance where permitted.
