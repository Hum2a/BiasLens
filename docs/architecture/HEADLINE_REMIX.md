# Headline-remix inputs: original vs reframed headline pairs (PRJ-5882)

- **Version:** `headline-remix-v1` (`packages/shared/src/headlineRemix.ts`, `buildHeadlineRemix`); exposed as `headlineRemix` on full MemeBriefs/handoff payloads (`GET /api/v1/stories/:id/brief?mode=full`). Compact pick briefs omit it to preserve the token budget.
- **Purpose:** package the framing-contrast angle as a ready-to-use card/brief block: the publisher's original headline alongside generated neutral and opposite-lean rewrites, plus loaded-word callouts traced back to the exact original headline text.

## Inputs

- `headline` (original, verbatim), `sourceName`, optional canonical `url`, cluster/outlet lean estimate `biasScore` (-100 left .. +100 right), `now`.
- Uses the shared deterministic lexicons (`LOADED_TERMS`, `LEFT_CUES`, `RIGHT_CUES`, `ESTABLISHMENT_CUES`).

## Output (`headlineRemix`)

- `generated: true`, `label: "generated_headline_remix"`, `labelText: "Generated framing drafts - not quotes and not claims of fact."`, plus `disclaimer` and `captionSafety` guidance.
- `original { sourceName, headline, url }`: the unmodified source headline.
- `neutralRewrite { generated: true, label: "generated", labelText, text, notes[] }`: visibly prefixed `Generated neutral rewrite:`; mapped loaded/cue terms are replaced with neutral wording, with notes listing replacements/skipped terms.
- `oppositeLeanRewrite { generated: true, label: "generated", labelText, direction: "left" | "right", text, notes[] }`: visibly prefixed `Generated <direction>-leaning rewrite:`; direction opposes the outlet/cluster bias (or dominant cue direction), flipping directional cue terms where mapped. Every rewrite is labelled as generated in both structured fields and visible text; it is never presented as a quote or publisher wording.
- `loadedWords[] { term, category: "loaded" | "left_cue" | "right_cue" | "establishment_cue", weight, trace { field: "headline", start, end, matchedText, context }, neutralReplacement, oppositeReplacement }`: every callout traces to an exact original headline span (`headline.slice(start, end) === matchedText`), including loaded-word callouts.
- `provenance { version, method: "deterministic_lexicon_templates", computedAt }`.

**Tests:** `apps/api/test/handoff-caption-remix-deeplink-longdesc.test.ts` verifies generated labels on every rewrite, neutral/opposite transformations, traceable loaded words, schema validation of full brief/handoff `headlineRemix`, and compact stripping.
