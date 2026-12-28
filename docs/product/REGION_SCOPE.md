# Regional and locale scope — UK-first with global English sources

- **Ticket:** PRJ-5443 (Humza decision 2026-12-28)
- **Status:** Accepted

## Decision

- **Primary audience/region:** United Kingdom (England, Scotland, Wales, Northern Ireland), English.
- **Sources:** UK-first outlets (BBC, Guardian, Sky etc.) plus global English sources (e.g. GDELT global, Al Jazeera English, international feeds) so users can compare framing across borders.
- **Default ranking:** presets default to UK relevance where a region factor exists (balanced/deep-dive/meme-hunt); global stories remain eligible and can be filtered.
- **Locales:** UI dates/numbers localised via browser (`Intl`/`toLocaleString`); metadata timestamps stored UTC; language code preserved.
- **Non-English sources:** disabled/out of scope for v1 translation; can be added later with language detection/translation fast-follow.
- **Devolved nations:** avoid England/London default; source taxonomy includes region (`GB-ENG`, `GB-SCT`, `GB-WLS`, `GB-NIR`) and story geo extraction fast-follow.

## Implementation notes

- Registry publisher/feed `region` field: `GB` primary, `GLOBAL`/`US` etc. for others; source audit lists UK-first enabled feeds.
- UI copy uses British English spelling ("colour", "personalised", "recognise").
- Future i18n: RTL layout readiness and translation pipeline tickets remain fast-follow; no claim of full localisation in v1.
