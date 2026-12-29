# Meme format catalogue & fit scoring (PRJ-5881)

- **Version:** `meme-format-catalogue-v1` (`packages/shared/src/formatCatalogue.ts`; public `GET /api/v1/formats`; brief `formatFit`; handoff format gate).
- **Purpose:** map story type/context to meme.humza formats with deterministic, explainable fit scores and reject unknown formats at handoff.

## Catalogue

| Format id | Aliases (resolved) | Story types | Asset policy | Best for |
| --- | --- | --- | --- | --- |
| `headline-remix` | `headline_remix`, `remix` | headline_remix, comparison, reaction | original_layout_only | Any headline; strongest when wording/framing is the joke |
| `two-panel-pov` | `two-panel`, `two_panel`, `pov` | comparison, reaction | original_layout_only | Multi-source clusters / framing spread |
| `reaction-caption` | `reaction`, `reaction_caption`, `caption` | reaction, headline_remix | original_layout_only | Quirky/emotional/absurd stories with a punchline |
| `before-after` | `before_after`, `then-vs-now` | timeline, comparison | original_layout_only | U-turns, policy changes, launches, resignations, timelines |
| `lore-card` | `lore_card`, `lore` | lore, explainer | cc0_assets_only | Fandom deep cuts, canon debates, backstory |
| `tier-list` | `tier_list`, `tierlist`, `ranking` | list, comparison | original_layout_only | Lists, rankings, best/worst round-ups |
| `chart` | `graph`, `framing-chart` | chart, explainer, comparison | original_layout_only | Numbers, polling, high framing spread |
| `long-description` | `long_description`, `explainer`, `longform` | explainer, timeline, chart | original_layout_only | Complex policy/economic/multi-source stories |

All formats are renderable with original BiasLens layouts/CC0 assets or user-owned assets; none require copyrighted stills. Every format maps to a publishable template id in the template licensing register (PRJ-6163).

## Fit scoring (`scoreFormatFit` / `suggestFormatsForStory`)

Deterministic signals with reasons: framing spread (clusters), member/source count, numbers (`HAS_NUMBER`), change/timeline cues, reaction/absurd wording, lore/fandom cues (`fandomDepth`), list/ranking phrasing, explainer/policy topics, risk score (penalises reaction formats at risk ≥60), fandom top community. Each format returns `{ formatId, name, score 0–100, reasons[], assetPolicy }` sorted by score. `suggestFormatsForStory` is restricted to publishable templates.

- **Brief:** `buildMemeBrief` keeps existing `suggestedFormats` (all catalogue ids after the template publish gate) and adds `formatFit` (top 4 scored catalogue fits) in full brief payloads; compact pick bundles strip both `formatFit`/`discoverability` to preserve token budget.
- **Handoff gate:** `createHandoff` resolves `format` through `resolveFormatId` (aliases accepted); unknown formats return `400 UNKNOWN_FORMAT` with the known format list. The original `format` string is preserved in events/responses while canonical id drives cooldowns/dedupe.

**Tests:** catalogue completeness and resolvable aliases, deterministic scoring (comparison → two-panel/chart, timeline → before-after, fandom → lore-card, list → tier-list), brief `formatFit` ∈ catalogue, unknown handoff format rejected `400 UNKNOWN_FORMAT`, alias `two-panel` accepted.
