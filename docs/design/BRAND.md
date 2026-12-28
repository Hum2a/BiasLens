# BiasLens brand kit (minimal)

- **Tickets:** PRJ-5411, PRJ-5412, PRJ-5410 (Humza approved 2026-12-28)
- **Name:** BiasLens (locked)
- **Positioning line:** **"See how the same story is told across the press."**
- **Short description:** Fresh, clustered, explainable headlines for humans and meme agents. Estimates, not verdicts.

## Voice

- Neutral, clear, honest about uncertainty. Never partisan, never mocking; attribute opinions to sources.
- Always pair "bias" with "estimate, not verdict"; pair scores with confidence and evidence.
- Agent-facing copy is direct and tool-oriented; human-facing copy is readable and calm.

## Colour tokens (see `apps/web/src/styles.css`)

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `--ink` | `#17181c` | `#f2efe7` | Primary text / wordmark |
| `--paper` | `#fbf8f2` | `#111317` | Warm paper background |
| `--paper-raised` | `#ffffff` | `#1a1d24` | Cards/panels |
| `--accent` | `#0f766e` | `#2dd4bf` | Meme/action accent (teal, not party colours) |
| `--spectrum-left` | `#2563eb` | `#60a5fa` | Left-leaning end (blue) |
| `--spectrum-mid` | `#6b7280` | `#9ca3af` | Centre (neutral grey) |
| `--spectrum-right` | `#d97706` | `#fbbf24` | Right-leaning end (amber) |

Spectrum never relies on colour alone — always paired with signed numbers and text labels (colour-blind-safe blue/grey/amber).

## Typography

- **Headlines / brand:** Iowan Old Style / Palatino / Georgia serif stack (newsroom feel).
- **UI:** system UI sans stack.
- **Data / scores / provenance:** monospace stack for numeric honesty.

## Logo / mark

- Text wordmark: **BiasLens** (two-tone: "Bias" ink, "Lens" accent optional).
- Mark: rounded square with left→centre→right blue/grey/amber gradient and "BL" monogram; favicon `apps/web/public/favicon.svg`.
- Do not use outlet logos, publisher images or ripped franchise art in BiasLens or meme assets. No outlet logo in memes; text attribution only (`Headline via <Outlet>`).
- Clear space: at least the height of the "B" around the mark. Minimum digital size 24px (mark) / 90px (wordmark).

## Assets

- `apps/web/public/favicon.svg` — spectrum mark favicon.
- CSS tokens in `apps/web/src/styles.css` (light/dark/auto).
- Refreshed custom logo/OG card artwork is fast-follow (not blocking launch).
