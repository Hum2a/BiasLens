# Outlet name, logo and trademark use guidelines

- **Ticket:** PRJ-6164 (also PRJ-6163)
- **Status:** v1, 2026-12-28

## Names

- Outlet names (e.g. "BBC News", "The Guardian") are used **nominatively** to identify the source of a headline and link back to the original article. This is attribution, not endorsement.
- Do not add outlet names to meme captions in a way that suggests the outlet endorses the meme or BiasLens. The required credit line is neutral: `Headline via <Outlet>` / `Source: <Outlet> — <url>`.
- Do not abbreviate or alter outlet names; use the registry `attributionText` exactly.

## Logos and brand assets

- **No outlet logos are stored, displayed in memes, or used as social preview images by default.** Text names only.
- Publisher favicons/thumbnails are not fetched/stored unless a licence/terms record allows it (none in v1).
- BiasLens' own mark/wordmark is used for BiasLens; no third-party marks in our logo or templates.

## Meme templates and images

- Allowed: original templates/SVGs created for BiasLens/meme site, CC0/public-domain assets with provenance, licensed assets with recorded licence, AI-generated assets approved under spend policy (none in v1).
- Not allowed: ripped franchise art, screenshots of articles/pages, publisher photos, copyrighted audio, celebrity images without licence.
- Each template/asset has provenance fields (`assetId`, `source`, `licence`, `checkedAt`) in the asset register (fast-follow UI; v1 registry list in shared package).

## Social sharing

- Share cards use text/abstract original design + outlet name as source label, not publisher photos/logos.
- Safe preview text uses the neutral headline and `attributionLine`; no loaded framing invented by BiasLens.

## Takedown / correction

If an outlet objects to name use or attribution, contact the legal contact (placeholder pending Humza decision #6); we will correct promptly and record the decision. Repeat/trademark complaints are escalated to Humza.
