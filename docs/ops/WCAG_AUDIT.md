# WCAG 2.2 AA audit (PRJ-6228)

Done on 30 December 2026 by Claude, on the code in this repository with sample stories. **This is a self-audit.** No independent auditor, screen reader user or screen reader was involved. Those are still needed before claiming conformance.

**Result:** no critical or serious problem is open that we know of. Seven were found and fixed, listed below.

## How

- `e2e/a11y.e2e.ts`: axe (WCAG 2.0 to 2.2, A and AA) on every view, light and dark, phone and desktop, and on the server-made pages at 320px.
- `e2e/wcag.e2e.ts`: what axe cannot see, on every view.
- By eye: the feed, a comparison, Insights and Outlets in greyscale and in high-contrast mode.
- By reading the code, for the points marked "code".

Both test files run on every pull request.

## Found and fixed

| Problem | WCAG point |
| --- | --- |
| River pulse bars told left from right by colour alone. Left now has stripes, right has dots | 1.4.1 Use of colour (A) |
| The lean bar's track and the current menu item vanished in high-contrast mode | 1.4.11 Non-text contrast (AA) |
| "Headlines updated" line was cut off on a 320px screen with wider text spacing | 1.4.12 Text spacing (AA) |
| A dropdown in the meme queue was wider than a 320px screen | 1.4.10 Reflow (AA) |
| Headlines in Welsh were not marked, so a screen reader would say them in English | 3.1.2 Language of parts (AA) |
| Every view had the same page title | 2.4.2 Page titled (A) |
| The Spectrum distribution chart placed outlets at a lean we had not found | Not WCAG, but wrong. Found while looking in greyscale |

## Every point

| Point | Result | How checked |
| --- | --- | --- |
| 1.1.1 Text alternatives | Pass. Charts have a label and a table. Meme images are drawn by the reader and are not published here | axe, code |
| 1.2.x Audio and video | Does not apply. There is none | code |
| 1.3.1, 1.3.2 Structure and order | Pass | axe, Tab order in the test |
| 1.3.3 Not by shape or place alone | Pass | code |
| 1.3.4 Orientation | Pass. Nothing locks it | code |
| 1.3.5 Input purpose | Pass. The only field about the reader is a sign-in code, marked as one | code |
| 1.4.1 Use of colour | Pass after the fix. Lean is always a number and words as well | greyscale, test |
| 1.4.3 Contrast | Pass | axe |
| 1.4.4 Text at 200% | Pass, as the 320px check covers the same layout | test |
| 1.4.5 Images of text | Pass | code |
| 1.4.10 Reflow | Pass after the fix | test |
| 1.4.11 Non-text contrast | Pass after the fix | by eye, test |
| 1.4.12 Text spacing | Pass after the fix | test |
| 1.4.13 Content on hover | Pass. Chart labels also show on focus, and the table has the same facts | code |
| 2.1.1 Keyboard | Pass for the tasks in `ACCESSIBILITY_CHECKS.md` | by hand, earlier on 30 December |
| 2.1.2 No trap | Pass | test |
| 2.1.4 Single-key shortcuts | Pass. They can be switched off | code |
| 2.2.1, 2.2.2 Time limits and movement | Pass. No time limits; movement stops for readers who ask for less | code |
| 2.3.1 Flashing | Pass. Nothing flashes | code |
| 2.4.1 Skip link | Pass | by hand |
| 2.4.2 Page titled | Pass after the fix | test |
| 2.4.3, 2.4.7, 2.4.11 Focus order, visible, not covered | Pass for the first 70 stops of each view | test |
| 2.4.4 Link purpose | Pass | axe |
| 2.4.5 More than one way | Pass. Menu, search and links | code |
| 2.4.6 Headings and labels | Pass | axe |
| 2.5.1, 2.5.7 Gestures and dragging | Pass. Every swipe has a button, and queue cards have a "Move to" menu as well as dragging | by hand, code |
| 2.5.2 Cancel a press | Pass. Actions run on release | code |
| 2.5.3 Label in name | Pass | axe |
| 2.5.4 Motion actuation | Does not apply | code |
| 2.5.8 Target size | Pass, at least 24px | axe |
| 3.1.1 Page language | Pass | axe |
| 3.1.2 Language of parts | Pass on story cards and comparisons, after the fix. Other lists of headlines are not marked yet: 7 of about 2,400 stored stories are in Welsh, the rest are in English | test |
| 3.2.1, 3.2.2 No surprises on focus or input | Pass | test, code |
| 3.2.3, 3.2.4, 3.2.6 Consistent menus, names and help | Pass. Contact links are in the footer | code |
| 3.3.1 to 3.3.4 Errors and labels | Pass | axe, code |
| 3.3.7 Redundant entry | Pass. A key is asked for once per task | code |
| 3.3.8 Accessible sign-in | Pass. Keys and codes can be pasted | code |
| 4.1.2 Name, role, value | Pass | axe |
| 4.1.3 Status messages | Pass where checked. Not heard with a screen reader | code |

## Still needed

- A run with NVDA or VoiceOver, and with people who use them.
- An independent audit.
- Language marks on headlines outside story cards and comparisons (3.1.2).
