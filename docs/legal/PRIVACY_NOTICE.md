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
- BiasLens has no reader accounts. Your choices are kept in your own browser, and we do not store them. The page sends us the ids of saved stories to load them, and your words when you search. Our logs keep neither. The choices are there only to do what you asked for, so no consent banner is needed. If we ever add analytics that is not essential, we will ask first.
- You can download or delete all of it on the Saved page, under "Your data in this browser".
- Server/API uses no cookies; authentication uses explicit `Authorization: Bearer` headers, not cookies.

What your browser keeps:

| What | Names in browser storage |
| --- | --- |
| Stories you saved, with your order, notes, collections and meme board | `biaslens_saved`, `biaslens_reading_order`, `biaslens_collections`, `biaslens_queue_board`, `biaslens_queue_notes` |
| Stories you marked as read | `biaslens_read_ids` |
| Alerts you turned on for saved stories, and how those stories looked last time | `biaslens_saved_alert_opts`, `biaslens_saved_alert_batched`, `biaslens_saved_snapshots` |
| Outlets you follow, hide or trust more, and names you follow | `biaslens_followed_sources`, `biaslens_hidden_sources`, `biaslens_source_trust`, `biaslens_followed_names` |
| Your last 8 searches, and searches you saved | `biaslens_search_history`, `biaslens_saved_searches` |
| Codes for problems you reported, outlets you suggested and tasks you gave to agents | `biaslens_reports`, `biaslens_suggested_sources`, `biaslens_given_tasks` |
| How the page looks and sorts: theme, text size, spacing, order, grouping and shortcuts | `biaslens_theme`, `biaslens_text_size`, `biaslens_density`, `biaslens_sort`, `biaslens_group_by`, `biaslens_chrono`, `biaslens_legacy_profile`, `biaslens_shortcuts`, `biaslens_status_open` |
| Which welcome messages you have closed | `biaslens_onboarding_seen`, `biaslens_feed_setup`, `biaslens_compare_tour`, `biaslens_ranking_changelog_seen_v…` |
| A copy of the last headlines, shown when you are offline | `biaslens_feed_copy` |

## If you are named in a headline

BiasLens shows headlines that outlets have published, so it can hold names of people in the news. A name reported at least three times by two outlets gets a page that groups that coverage. It describes the coverage, not the person, and we never guess at anyone's politics, health or beliefs. You can ask us to remove your page or a story.

## Your rights

Contact the privacy contact at `biaslens@humza.website`. You can request access, correction, erasure or portability, or object to processing based on legitimate interests. We respond within 1 month. You can complain to the ICO (UK) or your local supervisory authority.

## Processors

Listed in [PROCESSORS.md](PROCESSORS.md), with where they are and what they handle. No data is sold. We give notice there before adding one.

## Changes

Material changes posted with a changelog note; continued use after notice constitutes acceptance where permitted.
