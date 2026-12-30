# What to reuse from the playground

Checked against [Hum2a/playground](https://github.com/Hum2a/playground) at commit `3581631` on 30 December 2026: 654 specimens and the `@hum2a/playground` React kit. MIT licence.

Decisions were made from each specimen's name and family, and by reading the code of the three we adapted. The rest were not run one by one.

**Reuse** means copied as it is. **Adapt** means the idea is used but the code is ours. **Ignore** means do not use it here.

## Why so little is copied

A specimen is a whole demo page: its own paper background, fixed colours, Georgia type, a Run button and a script. The fifty newspaper specimens share one stylesheet with ten movements in it. Copying one would bring all of that, and colours that do not follow our light and dark themes.

## Reuse

| Piece | Where it is used | Check |
|---|---|---|
| `--motion-duration` (180 ms) and `--motion-ease` | `--motion-quick` and `--motion-ease` in `apps/web/src/styles.css` | A test compares both with the snapshot in `docs/design/playground/tokens.css` |

Other tokens (colours, type, spacing) are kept in the snapshot for reference. BiasLens has its own, checked for contrast.

## Adapt

| Specimen | Becomes | What changed |
|---|---|---|
| `editorial/live-blog-entry-insert` | `insert` | Fades instead of wiping open, 180 ms instead of 360 |
| `editorial/lead-story-promotion` | `reorder` | The card slides from its real old place instead of a rule being drawn |
| `editorial/article-open-from-teaser` | `expand` | 8 px instead of a full-height roll |

Both versions end in the same state: the final content, shown at once when reduced motion is on. Tests cover that for ours. A picture comparison would mean nothing, because the look was not copied.

## Could be adapted later

| Specimen | For |
|---|---|
| `editorial/headline-correction-strike`, `inline-correction-replace`, `copy-edit-strike-and-replace` | Edited headlines on the timeline, and the wording view |
| `editorial/correction-notice-insert` | Correction notices |
| `editorial/reading-progress-rule` | Long pages such as the method |
| `android/tab-indicator-stretch`, `apple/spring-selection-pill` | Tabs |
| `android/snackbar-rise`, `apple/copy-confirmation-morph` | "Copied" and undo messages |

## Ignore: newspaper family

| Specimens | Why |
|---|---|
| `breaking-ticker-crawl`, `market-ticker`, `ticker-pause-on-focus` | Text that moves by itself is hard to read and must be pausable. Our feed moves only when stories change. |
| `breaking-news-banner-slam`, `late-edition-stamp`, `race-called-stamp`, `retraction-takeover`, `section-flag-drop` | Drama added by us would colour the news we are meant to compare neutrally. |
| `black-bar-redaction-reveal`, `document-declassification`, `redaction-apply` | Suggests hidden secrets. |
| `election-needle-sweep`, `map-result-fill`, `seat-count-tally`, `stat-callout-rise` | We publish no election results, and a sweeping needle suggests precision we do not have. |
| `headline-typeset-reveal`, `typewriter-headline-entry`, `kicker-to-headline-cascade`, `headline-reflow`, `ink-registration-align` | Delays reading the headline. |
| `broadsheet-page-turn`, `half-fold-open`, `paper-peel-reveal`, `press-roll-reveal`, `plate-swap-transition`, `front-page-replate`, `modular-page-replate`, `masthead-assemble`, `grid-rule-construction`, `column-reflow`, `lead-column-expansion`, `grid-collapse-to-mobile` | Moves the whole page. Too much for a feed people open many times a day. |
| `contact-sheet-focus`, `photo-lead-expand` | We show no publisher pictures. |
| `pull-quote-extraction` | We hold headlines and short excerpts, not article text. |
| `article-close-return`, `document-compare-split`, `editorial-bracket-draw`, `evidence-annotation`, `margin-note-slide-in`, `proof-to-final-toggle`, `proofreader-mark-reveal` | Our comparison is a table that must work on a phone and with a screen reader. |

## Ignore: other families

| Family | Count | Why |
|---|---|---|
| Persona, Naruto, My Hero Academia, Dragon Ball, Pokémon, manga, Final Fantasy, Splatoon, Nier, Metal Gear, Danganronpa, Cyberpunk, Ace Attorney | 350 | Recognisable styles of games and shows owned by others. Wrong tone for news, and could look like an endorsement. |
| Netflix, PlayStation | 97 | Same, for companies. |
| Android, Apple | 100 | Copies of phone interfaces: gestures, unlocking, notifications. The browser and phone already provide these. The four above are the exceptions. |
| Music equipment | 50 | Meters and knobs with no matching data here. |
| Original | 7 | Full-screen game-style effects. |

## Ignore: React kit

| Pieces | Why |
|---|---|
| `Button`, `IconButton`, `Card`, `Badge`, `Chip`, `Dialog`, `Tabs`, `Tooltip`, `Toggle`, `TextField`, `SelectList`, `Notice`, `Meter`, `Kbd`, `Spinner` | We already have these, or use the browser's own, themed and tested. A second set would add weight and a second look. |
| `Dialogue`, `Portrait`, `LockPlate`, `Tray`, `Countdown`, `Stat`, `ResultBanner`, `PlaygroundRoot`, `SpecimenEmbed` | Made for games or for the playground itself. |

## Updating this list

Compare the playground's newest commit with the one above, look only at specimens added since, and replace the token snapshot with its new commit in the header.
