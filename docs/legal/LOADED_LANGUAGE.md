# Loaded-language lexicon and neutral rewrite rules

- **Ticket:** PRJ-6196 (supports PRJ-6194)
- **Code:** `packages/shared/src/rubrics.ts` (`LOADED_TERMS`, `LEFT_CUES`, `RIGHT_CUES`, `SENSATIONALISM_CUES`), `checkNeutralVoice`, `validateCaption`

## Neutral voice rules (`voice-v1`)

- Use neutral verbs: *said, announced, reported, criticised, opposed, proposed, approved, rejected*.
- Avoid loaded/mocking terms: slams, blasts, destroys, humiliates, clown, idiot, moron, disgrace, shameful, outrageous, regime, propaganda, radical, far-left/far-right (as adjectives in house voice), woke, scaremongering, bombshell, explosive, pathetic, disgusting, traitor, evil.
- Attribute opinions to sources ("critics said…", "the party described…"); never state opinion as BiasLens's own view.
- Do not put loaded terms in quotes from a headline unless citing the headline verbatim with attribution.
- Keep headlines verbatim when showing the publisher's headline (never rewrite as the publisher's); generated summaries use `"<sources> report: <representative headline>"` without added adjectives.
- Meme caption drafts use safe neutral templates; any headline-derived draft is skipped when prompt-injection or caption guardrails fail.

## Rewrite examples

| Loaded | Neutral rewrite |
| --- | --- |
| "Minister slams opposition in bombshell row" | "Minister criticises opposition in parliament exchange" |
| "Council blasted over bins chaos" | "Council criticised over bin collection delays" |
| "Migrants flood border as crisis erupts" | "Border arrivals rise as officials debate policy" |
| "Woke teachers destroy education" | "Teachers' union disputes curriculum changes" |

## Partisan framing cues

`LEFT_CUES`/`RIGHT_CUES` are used **only** to estimate framing direction with evidence terms shown; they never change the headline text and are not used for caption generation. Lexicon changes bump `lean-v1` → `lean-v2` + eval run + RANKING_CHANGELOG entry. Swapped-cue tests keep symmetry; terms are reviewed to avoid party/politician name bias (`PRJ-5744 fast-follow`).
