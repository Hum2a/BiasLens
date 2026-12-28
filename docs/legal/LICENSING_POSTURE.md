# Licensing posture for headlines, excerpts and images

- **Tickets:** PRJ-5406, PRJ-5456, PRJ-6160, PRJ-6161 (initial), PRJ-6163 (reference)
- **Status:** v1 policy, 2026-12-28. Not legal advice; Humza/legal review before public launch.

## Core rule

BiasLens stores and serves **metadata and a short excerpt only**, links to the original publisher, attributes the outlet, and **never republishes full article text or scrapes around paywalls**. Memes use **headlines, facts and our own/original/CC0/generated visual assets only**. Publisher images are not used unless a licence is recorded.

## Field-by-field matrix

| Field | Allowed in API/UI? | Allowed in meme handoff/meme? | Limit / condition |
| --- | --- | --- | --- |
| Headline / title | Yes, verbatim with attribution | Yes, as factual reference/quote with source credit | No alteration of meaning; remixed/phrased caption must be clearly commentary |
| URL (canonical link) | Yes | Yes, attribution link-back in caption/long description | Always link to publisher's canonical URL; no redirect wrappers in output |
| Short excerpt / standfirst | Yes, if provided by feed/API | Facts may be paraphrased; verbatim excerpt <= 280 chars with attribution | Hard cap 280 chars; strip HTML; no article-body extraction |
| Author / byline | Yes if in feed | Optional credit | Public byline only |
| Published/updated timestamp | Yes (UTC) | Optional | Normalise; keep original precision |
| Publisher name / logo | Name yes; logo only per brand guidelines | Name as credit; **no logo in memes by default** | Do not imply endorsement |
| Article body / full text | **No** | **No** | Never stored beyond feed excerpt cap |
| Paywalled content | **Metadata only** (headline, standfirst if in feed/API, link, timestamp) | Headline + link + facts already in metadata | No login/cookie/archive bypass; no scraping |
| Images / thumbnails | Only if `imageRights` = licensed/cc0/owned/generated; otherwise not stored/displayed | Only licensed/CC0/owned/generated | Default: no image stored or shown (text-first cards) |
| Social metrics | Only if licensed/API terms allow | Aggregate signals only | No scraped private data |

## Paywall / licensed-wire rules

- Sources tagged `paywall: true` or `licenceStatus: licensed_wire` default to **metadata-only** and are **disabled** until a written licence/terms record exists (`licenceRef`, `checkedAt`, `expiresAt`).
- Examples in v1 seed: FT, Economist, Telegraph, Times, Bloomberg, WSJ, AP, Reuters, AFP, PA, dpa — all **disabled or metadata-only**; no scraping.
- Excerpt length per source = `min(source.maxExcerptChars, 280)`; paywalled = `min(..., 160)` and no author/body enrichment.
- If a licence expires or is revoked, polling stops immediately and stored items are flagged for retention review/takedown (see [retention](RETENTION_POLICY.md)).

## Attribution and link-back

- Every API story includes `attribution` and `source.url`; UI cards always show outlet + timestamp + link out.
- Meme briefs include `attributionLine` (e.g., `Source: BBC News — <link>`) and a `sourceCredit` field for the long description/caption.
- Memes must not use outlet logos or imply endorsement. For Guardian content, Guardian branding/attribution requirements are surfaced in the source registry (`attributionText`) and enforced in brief/handoff.
- Removed/takedown items return `410 Gone` or are omitted from feeds; cached copies expire per retention.

## Meme visual assets

- Allowed: original templates/art created for BiasLens/meme site, CC0/public-domain assets, licensed stock with recorded licence, or AI-generated assets approved under spend policy (none in v1).
- Not allowed: ripped franchise art, publisher photos, screenshots of articles beyond fair quotation limits, copyrighted audio.
- Registry: `data/asset-provenance.json` / `meme_templates` table fast-follow; v1 ships template allow-list in shared package (original/CC0 SVGs).

## Source onboarding checklist (must pass before `enabled: true`)

1. Identify publisher and feed endpoint; record ownership and region/language.
2. Fetch and read robots.txt + terms of service; record `robotsStatus`, `tosStatus`, `tosCheckedAt`, `tosUrl`.
3. Classify licence: `open_feed`, `api_free`, `api_key_free_tier`, `licensed_wire`, `paywall`, `unknown`.
4. Record excerpt limit, attribution text, image rights, cadence, expected load, contact.
5. Add a recorded fixture + contract test (offline) and a live smoke check.
6. Enable in seed/staging, monitor health for 24 h, then production.

## DMCA / notice-and-takedown

See [takedown process](#takedown-process): any publisher can email the legal contact `biaslens@humza.website` (Humza decision 2026-12-28). We acknowledge within 2 business days and remove/disable within 5 business days or faster where required by law. Record in audit log; do not restore without review.

## Takedown process

1. Receive notice at nominated legal contact; log ticket with URL, claimant, basis.
2. Verify identity/ownership; disable source or article (`takedown` state) in registry/DB.
3. Purge derived summaries/excerpts/briefs and invalidate caches; keep minimal audit record per retention policy.
4. Reply to claimant; document outcome; update source licence status if recurring.
5. Appeal route: publisher/outlet correction contact at `biaslens@humza.website` (PRJ-6192 fast-follow).
