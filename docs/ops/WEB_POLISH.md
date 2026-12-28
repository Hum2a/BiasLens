# Reader web polish: SEO, social cards, localisation and keyboard controls

- **Tickets:** PRJ-6230, PRJ-6231, PRJ-6232, PRJ-5941
- **Status:** v1, 2026-12-28

## SEO (PRJ-6230)

- `apps/web/index.html`: canonical URL `https://biaslens.humza.website/`, `robots` meta, Open Graph/Twitter meta, JSON-LD `@graph` (`WebSite` + `Organization` with `inLanguage: en-GB`, logo `favicon.svg`).
- `apps/web/public/sitemap.xml` lists homepage + methodology anchor; API `/robots.txt` references `https://biaslens.humza.website/sitemap.xml` and disallows `/api/v1/admin/`.
- Story/cluster canonical URLs are represented by API provenance (`story.canonicalUrl`, `cluster.id`) and reader citation links point to publisher canonical URLs; dynamic per-cluster SEO pages are fast-follow (SPA served single index).

## Social sharing cards with safe previews (PRJ-6231)

- `apps/web/public/og-card.svg` — original text-only card (blue/grey/amber spectrum mark, tagline, "ESTIMATES, NOT VERDICTS · biaslens.humza.website"); no publisher images/logos, no personal names.
- Meta `og:image`/`twitter:image` point to the static safe card; title/description match positioning line; `og:image:alt` provided.
- No headline text is embedded in static social preview image; dynamic per-cluster previews must reuse only safe template + headline + attribution, never publisher thumbnails, and are fast-follow.

## Localisation readiness (PRJ-6232)

- Dates/clocks use `toLocaleString`/`Intl` based on user locale (`formatClock`); numbers use `formatNumber(value, locale?, options?)` wrapping `Intl.NumberFormat` with fallback.
- `localeDirection(locale)` detects RTL base languages (ar, he, fa, ur, ps, yi, dv, ku, ckb); App sets `document.documentElement.lang` and `dir` from `navigator.language`; CSS mirrors text alignment and accent borders under `[dir="rtl"]` while keeping the bias spectrum LTR.
- UI copy is British English; metadata stored/displayed UTC; timezones localised in browser. No translated UI strings in v1 (fast-follow).

## Keyboard-first river navigation (PRJ-5941)

| Key | Action |
| --- | --- |
| `j` / `k` | Focus next / previous story card (wraps; scrolls into view; visible focus ring) |
| `o` | Open focused story source in new tab (`noopener noreferrer`) |
| `s` | Open meme brief / send focused story to meme queue |
| `m` | Open compare coverage for focused story (when multi-outlet) |
| `Esc` | Close compare/brief panels |

Keys are ignored while typing in inputs/selects/textareas. Pure wrap logic `nextFocusIndex` is unit tested; a visible keyboard hint is shown above the river.
