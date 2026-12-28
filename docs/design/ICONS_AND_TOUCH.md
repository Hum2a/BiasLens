# Attribution badges, iconography and touch/mobile accessibility

- **Tickets:** PRJ-6005 (attribution badges), PRJ-6011 (iconography + spectrum glyphs), PRJ-6019 (touch targets, gesture alternatives, one-handed reach)
- **Status:** v1, 2026-12-28 · code `apps/web/src/badges.tsx`, `apps/web/src/icons.tsx`, `apps/web/src/styles.css`; tests `apps/web/src/icons.test.ts`

## Attribution badge system (PRJ-6005)

Defined in `ATTRIBUTION_BADGES` (`apps/web/src/lib.ts`) and rendered by `AttributionBadge` / `AttributionLegend` (`badges.tsx`). Every badge combines a **distinct shape**, a **text label** and a **border treatment**, so meaning survives greyscale and colour-blindness:

| Kind | Shape | Label | Border | Meaning |
| --- | --- | --- | --- | --- |
| `agent` | diamond | **Agent** | dashed | Selected or drafted by an automation agent (e.g. brief packet) |
| `human` | circle | **Human** | solid | Added or curated by a person (e.g. saved locally) |
| `human-verified` | shield | **Human-verified** | double width | Reviewed and approved by a person |
| `imported` | square | **Imported** | dotted | Headline metadata imported from a publisher feed |

Usage: river cards carry **Imported** (feed metadata); brief drawer carries **Agent** (`Agent brief`); saved-library entries carry **Human · saved locally**; future review/verification surfaces use **Human-verified**. Legend appears in onboarding, footer, and methodology page; methodology renders the full legend with descriptions. Contrast uses `--ink` on `--paper-raised` token pair (AA), with no colour-only distinctions. Unit test asserts unique shapes/labels and metadata completeness.

## Iconography and spectrum glyph set (PRJ-6011)

`Icon` component (`icons.tsx`): inline SVG, 24px viewBox, `strokeWidth=1.75`, round caps/joins, `currentColor`, `fill=none` except filled bookmark variant. All paths live in `ICON_PATHS`; sizes 14/15/16/18/20 used contextually.

Custom BiasLens glyphs:
- `spectrum` — horizontal baseline with three vertical marks (signed lean distribution).
- `cluster` — centre node with satellite nodes (same story across outlets).
- `meme` — speech bubble with text lines (memeability/brief).

Rules:
1. **No emoji as UI icons.** Replaced save star (☆/★) with `bookmark`/`bookmarkFilled` plus text "Save"/"Saved"; opportunity/risk list markers use `sparkles`/`alert` icons with text labels. SVG chart annotations use plain geometric text/ASCII, not emoji buttons.
2. **Labelled-icon policy:** ambiguous actions always pair the icon with a visible text label (e.g. "Save", "Share", "River", "Saved", "Insights"). Purely decorative icons are `aria-hidden="true"`; icon-only controls must have `aria-label`.
3. **Consistent gallery:** Methodology page renders `IconGallery` grouped by Actions / Status / Custom BiasLens / Insights / Accessibility with each label + name; unit test asserts every gallery entry maps to defined paths, labels are non-empty and emoji-free, custom glyphs included.
4. **File organisation:** `ICON_PATHS` accepts only known `IconName`s (TypeScript `Record`), so unknown icon names fail typecheck.

## Touch targets, gesture alternatives and reach (PRJ-6019)

- **Target sizes (WCAG 2.5.8/2.5.5):** under `@media (pointer: coarse)`, buttons, links styled as buttons, `.beat-btn`, `.nav-btn`, `.seg-btn`, `summary`, text/search inputs, selects and range inputs get `min-height: 44px; min-width: 44px` with increased padding and gap (`styles.css`). Already-large primaries remain ≥44px; small density toggles inherit.
- **No hover-only actions:** every action (compare, brief, save, share, hide source, copy, export/import) is a visible button rendered in DOM at all times; hover only changes colour/underline, never visibility. SVG dots/points also expose keyboard focus + click/tap equivalents.
- **Gesture alternatives:** river keyboard shortcuts have visible buttons for every action (j/k focus corresponds to card order; all actions via buttons); mobile bottom bar duplicates nav; charts expose list alternatives (opportunity list with Send-to-meme buttons; compare table stacks on mobile; heatmap drill-down via click/tap and keyboard focus).
- **Thumb-zone reach:** on `max-width: 640px`, a sticky bottom `.thumb-bar` places primary destinations (River, Saved, Insights, Method) within thumb reach, with 48px targets and safe-area inset; footer padding prevents overlap. Desktop hides it (display none) and keeps header nav. Toast/feedback/status regions stay near the top/bottom edge without covering primary controls.
- **Audit checklist (manual + automated):** verify on 375×667 and 360×800 coarse-pointer emulation: all interactive elements ≥44px; no hover-only controls (search for `opacity: 0` reveals — none); primary nav reachable at bottom with one hand; landscape no horizontal scroll; keyboard-only pass; VoiceOver/TalkBack labels on icon buttons; contrast AA tokens. Run `npm run check:bundle` and web tests.
