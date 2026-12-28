# Insights data-visualisation design system

- **Tickets:** PRJ-6027 (design system), PRJ-6022 (spectrum distribution), PRJ-6023 (topic scatter), PRJ-6024 (loaded-language heatmap), PRJ-6025 (river pulse), PRJ-6026 (opportunity chart)
- **Status:** v1, 2026-12-28 · `apps/web/src/insights.tsx` (SVG charts) + `apps/web/src/viz.ts` (pure data helpers, unit-tested)

## Shared rules (PRJ-6027)

1. **Direct labelling over legends.** Points/bars carry text labels where space allows, or an accessible `<title>` + `aria-label` on hover/focus; colour is never the only signal.
2. **Colour tokens.** Use CSS custom properties only: `--spectrum-left` (blue), `--spectrum-mid` (neutral grey), `--spectrum-right` (amber), `--accent` (teal), `--warn` (caution), `--ink`, `--ink-faint`, `--line`, `--paper`. Works in light, dark and reduced-data modes.
3. **Uncertainty is shown, not hidden.** Spectrum distribution shades confidence band (cluster `biasConfidence`) and IQR box (Q1–Q3 of outlet leans); captions say "estimates, not verdicts".
4. **Sparse data is hatched.** Heatmap cells with n=1 use a diagonal hatch SVG pattern (`heat-sparse`) instead of a colour rate; n=0 shows `—`. `isSparseCell(sample)` encodes the rule (needs n≥2 for a rate).
5. **Empty states explain what will appear.** Every chart card has a plain-English title, a question it answers, and an empty message (`CHART_META` in `viz.ts`).
6. **Tooltips:** native SVG `<title>` tooltips state the exact values + plain-English meaning (e.g. "High-volume left-leaning coverage", "OPPORTUNITY: click to send to meme queue").
7. **Export PNG with caption.** Each chart card has "Export PNG": serialises the SVG, resolves CSS tokens, appends the mandatory caption (`vizCaption(title, sample, generatedAt)` with n and "not verdicts" note) and downloads a 2× PNG.
8. **Accessibility:** charts are `role="img"` with descriptive `aria-label`, keyboard-focusable dots (focus shows the outlet label), buttons have explicit labels, and the underlying tables/lists mirror the chart data where applicable.

## Charts

| Chart | Ticket | Data prep (`viz.ts`) | Encoding | Interaction |
| --- | --- | --- | --- | --- |
| River pulse — 24h | PRJ-6025 | `riverPulse(items, nowMs, tzOffsetMinutes)` buckets by local hour (timezone-aware via offset), totals + left/centre/right + breaking count; spike if ≥1 breaking story or ≥ mean+2σ (min 3) | Stacked bars blue/grey/amber, dashed mean line, ▲ spike marker, hour labels every 4h | SVG title tooltip per hour |
| Spectrum distribution | PRJ-6022 | `spectrumDots(item)` (one dot per outlet, deterministic beeswarm y offsets), `iqrSummary`, `quantile`, `median` | Horizontal −100..+100 axis, outlet dots, median line, hatched IQR box, confidence shading | Cluster select; focus/hover labels dot; clicking/focusing dot opens the outlet story |
| Coverage vs spectrum by topic | PRJ-6023 | `topicScatter(items)` aggregates mean median lean (x), story volume (y), mean memeability (size), spread; `quadrant` plain-English label | Bubble scatter with centre line, average-volume line, left/right tint, direct topic labels | SVG title tooltip with quadrant + values |
| Loaded-language heatmap | PRJ-6024 | `languageHeatmap(items)` rates loaded cues (shared `LOADED_TERMS` or bias signals) per source × topic, sample sizes, up to 2 example headlines | Grid of cells coloured amber by rate opacity, `loaded/sample` text, hatch when n=1 | Click cell → drill-down list of example headlines linking to the stories |
| Memeability vs spectrum spread | PRJ-6026 | `opportunityPoints(items)` flags risk ≥60 and marks opportunity when spread ≥25 & memeability ≥60 & risk <60 | Scatter with shaded opportunity zone (top-right), accent opportunity dots labelled, amber ring for risk-flagged points | Click opportunity point (or list button) sends the story to the meme brief queue |

## Tests

`apps/web/src/viz.test.ts` covers quantiles/IQR, dot ordering + offsets, topic quadrant labels, loaded-language detection (terms + signals) + heatmap rates/samples/examples/sparse cells, 24h timezone-aware pulse buckets + spike annotations, opportunity thresholds/risk flags, and design-system metadata/captions. Bundle budget (`npm run check:bundle`) still applies.
