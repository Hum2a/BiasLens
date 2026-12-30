# Motion

Live demos: open the site at `/#gallery` and go to "Motion".

| Movement | When | Length | What moves | With reduced motion |
|---|---|---|---|---|
| `insert` | A story joins the feed | 180 ms | Fades in from 8 px above | Appears at once with a "New" label |
| `reorder` | Stories change places in an update | 280 ms | Slides from its old place | Appears in its new place |
| `expand` | A comparison opens | 180 ms | Fades in from 8 px below | Appears at once |
| `shimmer` | Something is loading | Loops until loaded | Sheen on the placeholder | Still grey placeholder |

All but `shimmer` use the easing `cubic-bezier(0.22, 1, 0.36, 1)`: quick at first, then settling.

## Rules

- 320 ms at most, except for loading.
- Never move what someone is reading. Once the reader has scrolled down or paused updates, new stories wait behind a button. At the top of the page an update is shown at once, and the movement shows what changed.
- Animate `opacity` and `transform` only. Neither pushes other content, so layout shift stays the same.
- A card off screen before or after an update does not slide. A card that was off screen and is now on screen appears without moving.
- Never the only signal. The "New" label stays until the next update.
- Every movement is in `apps/web/src/effects.ts`, stops with reduced motion, and can be switched off on the live site. See `docs/ops/EFFECTS.md`.
