# Copyright policy — headlines, snippets and thumbnails

- **Tickets:** PRJ-6160, PRJ-5406, PRJ-6163
- **Status:** v1 working policy (not legal advice). Review with counsel before public launch.

## Headlines

Headlines are short factual titles. Using them to identify and link to the original story, with source attribution, is core to BiasLens and generally low risk, but we do not assume a blanket licence. We:

- display headlines verbatim only for the publisher's own feed/API item, clearly attributed;
- never present a rewritten headline as the publisher's;
- remove/replace on publisher request or takedown;
- do not use headlines as advertising or imply endorsement.

## Snippets / excerpts

- Cap at **280 characters** (paywall/unknown: **160**), plain text, no article-page scraping.
- Excerpt only from the publisher's own feed/API description; never reconstructed from page HTML.
- Paywalled/unknown licence sources: headline + link + timestamp only (no excerpt) unless explicitly allowed.

## Thumbnails and images

- **Default:** no publisher images stored or displayed in v1 (text-first reader/memes).
- Allowed images: original/CC0/licensed assets with provenance record (`assetId`, `licence`, `source`, `checkedAt`) or AI-generated with approval. Publisher OG images are **not** fetched/stored by default; if ever enabled, only with a recorded licence/terms permission.
- Memes may not use publisher logos/photos or ripped franchise art.

## Meme use

- Meme briefs may quote the headline and paraphrase facts, with attribution + link-back required.
- Captions are commentary/satire and must not state fabricated facts as true or defame living people.
- "Framing contrast" memes show multiple outlets' headlines side-by-side with outlet names.

## Open-source licence

- BiasLens code is MIT. Dependencies are pinned with a generated NOTICE/SBOM in CI (fast-follow); no GPL/AGPL code copied into the Worker without review.
- Legacy repo is MIT; archived code retains its original licence.

## Notices, counter-notices and repeat infringers

- Designated contact: `biaslens@humza.website` (Humza decision 2026-12-28).
- Valid notices: identify work, URL, contact, good-faith statement, signature. We remove/disable promptly and notify uploader if applicable.
- Repeat/pattern issues: disable source or agent key; record in moderation log.
- Misuse of the notice process (knowingly false claims) may be declined with explanation.

## Compliance checks

- **Checked on live data, 30 December 2026:** all 2,446 stored stories had a source and a secure link, the longest excerpt was 279 characters, and none of the 1,567 stories in the public list carried an image.
- CI test forbids storing `body`/full-text fields in normalised story records; excerpt length validator enforces caps.
- Source registry requires `licenceStatus`, `tosUrl`, `tosCheckedAt`, `imageRights` before enable.
- `docs/legal/OUTLET_BIAS_METHODOLOGY.md` and methodology page link to this policy.
