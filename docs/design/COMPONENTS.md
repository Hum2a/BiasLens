# Component look (PRJ-6007)

Open [`/#gallery`](https://biaslens.humza.website/#gallery) to see every shared component in every state. BiasLens does not use shadcn: components are plain React and CSS in `apps/web/src`.

| Rule | How |
| --- | --- |
| Borders | `--edge` on cards, main and standard buttons, tabs, dialogs and sliders. `--line-strong` on quiet buttons and dropdowns |
| Shadows | Never blurred. `--shadow-hard` for things that should stand out: the main action, dialogs, notices. `--shadow-lift` for cards and panels |
| Labels | Buttons, tabs, badges, chips and navigation use `--font-mono` |
| Size | Controls are at least 40px tall, and 44px on touch screens. Text links inside sentences are exempt |
| Focus | One ring for everything: 3px `--focus`, set once on `::focus-visible`. Never remove it |

| Component | Where |
| --- | --- |
| Button | `.btn`, with `.btn--primary` or `.btn--ghost` |
| Card | `.card` |
| Badge and chip | `.badge`, `AttributionBadge`, `ScoreChip` |
| Slider | `input[type="range"]` |
| Tabs | `Tabs` in `ui.tsx`, with arrow, Home and End keys |
| Tooltip | `Tip` in `ui.tsx`. Works by hover, tap and focus. Do not put essential text only here |
| Dialog | `<dialog className="dialog">` |
| Notice (toast) | `.banner--undo` inside a `role="status"` element |
| Command list | `SearchPalette` |
| Sheet | None. No page slides a panel in from the edge: the brief opens in the page, and on phones the menu and filters unfold in place |

`apps/web/test/ui.test.tsx` fails if a second focus style or a blurred shadow token is added.
