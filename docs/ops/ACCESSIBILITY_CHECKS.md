# Accessibility checks (PRJ-6016)

Target: WCAG 2.2 level AA. Public statement: `apps/web/public/accessibility.html`, served at `/accessibility`. Update it when a known problem is fixed or found.

## Keyboard run-through

Do this without a mouse after any change to navigation, story cards or panels.

| Step | Expected |
| --- | --- |
| Load the page, press Tab, then Enter | "Skip to headlines" is the first stop. The next Tab lands on the first headline. |
| Press `j` | Focus moves to the next story card, and it is visible. |
| Press `m` | The comparison opens and its heading has focus, on screen. |
| Press Escape | The comparison closes and focus returns to the story card. |
| Press `s`, then Escape | The same for the meme brief. |
| Use "Turn off keyboard shortcuts", then press `j` | Nothing moves. The choice is kept after a reload. |
| Press Ctrl+K, type, use the arrow keys, press Enter | Search opens with focus in the box. Enter opens the highlighted result and focus moves to it. Escape closes search. |
| On a phone, use only the buttons to save a story, send it to the meme queue, open the board, search and change a filter | Everything works without swiping. The bottom bar does not cover the last story. |
| On Insights, open "Show as a table" | Every chart has one. Heatmap counts are buttons that show example headlines. |

## Automated check

`axe-core` is a dev dependency of `apps/web`. With the sandbox and Vite running, use this in the browser console on each page, in both themes, and at 360px wide:

```js
const m = await import("/@id/axe-core");
const axe = m.default ?? window.axe;
(await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] })).violations;
```

At 360px, `target-size` can be reported for a button that is partly under the fixed bottom bar at that scroll position. Scroll it to the middle and run again before treating it as a fault.

CI runs the same check on every view and on the server-made pages (`e2e/a11y.e2e.ts`), and checks what axe cannot in `e2e/wcag.e2e.ts`. The full list of WCAG points and results is in `WCAG_AUDIT.md`.

## Not done

- No test with a screen reader, or with people who use one.
- No independent audit.
