# Core Web Vitals performance budget — reader UI

- **Ticket:** PRJ-6229 (supports PRJ-5945)
- **Status:** v1, 2026-12-28; enforced in CI via `npm run check:bundle` after `npm run build`.

## Budgets (gzip)

| Asset | Budget | Current (v1, 2026-12-28) |
| --- | ---: | ---: |
| JavaScript (all chunks) | ≤ 180 KB | ~79–85 KB |
| CSS | ≤ 30 KB | ~5 KB |
| HTML entry | ≤ 10 KB | ~1 KB |
| Total (excl. images) | ≤ 220 KB | ~90 KB |
| Initial images | SVG favicon/OG card only; no publisher images | ~3 KB |

Measure with `npm run build && npm run check:bundle` (script `scripts/check-bundle-size.mjs` gzips every file in `apps/web/dist`; fails CI if over budget). The GitHub `ci.yml` runs `check:bundle` after Build.

## Runtime budgets (targets, field-measured via synthetic/Lighthouse fast-follow)

| Metric | Target |
| --- | --- |
| LCP (mobile 4G mid-tier) | ≤ 2.5 s |
| INP | ≤ 200 ms |
| CLS | ≤ 0.1 |
| API `/feed` TTFB (cached/edge) | ≤ 300 ms p95 |
| API `/feed` uncached warm | ≤ 800 ms p95 (D1 bulk reads; PRJ-6102 read-path fix) |
| MCP `pick_for_meme` compact | ≤ 800 ms p95 |
| Time to first card (static shell + feed) | ≤ 1.5 s on broadband |

## Implementation notes

- No heavy UI/state libraries: React + Vite only; icons are inline/emoji/text; no web fonts (system/serif stacks) → zero font blocking.
- Feed requests use API ETag + `Cache-Control: public, max-age=30, stale-while-revalidate=60`; reader sets `Cache-Control: private, no-store` only when Authorization present (reader UI is anonymous).
- Live polling every 45s only when tab visible? (fast-follow: pause polling on hidden tab + save-data already defaults to paused/scan density).
- Images: no publisher thumbnails in river (text-first cards); static `og-card.png`/`favicon.svg` only.
- Meme assets handled by meme.humza.website; brief payload compact defaults ≤ ~10 KB; no images embedded unless licensed.
- Regression: `scripts/check-bundle-size.mjs` exits non-zero on budget breach; update this table + RANKING/WEB_POLISH changelog if budget deliberately changed.
