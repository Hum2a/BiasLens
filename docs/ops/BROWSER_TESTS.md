# Browser tests

`npm run test:e2e` starts the site on fixture data (no network, no keys) and runs `e2e/` in a real browser. On a developer machine it uses Microsoft Edge; in CI (`.github/workflows/browser.yml`) it uses Chromium.

| File | What it checks |
|---|---|
| `journeys.e2e.ts` | Ten reader journeys on desktop and phone: credit on every story, compare, share link, share picture, why this order, meme caption with credit, report a problem, feed setup, recovery after a failed load, and page shift under 0.05 while loading (PRJ-6154, PRJ-6030) |
| `a11y.e2e.ts` | axe against WCAG 2.2 A and AA on the main views, dark and light, desktop and phone (PRJ-6157) |
| `visual.e2e.ts` | 34 pictures of story cards and meme briefs at 320, 768 and 1280 px, dark and light, with long, right-to-left and high-risk content. Each also checks that the credit and lean label are not cut off (PRJ-6158) |
| `devices.e2e.ts` | Every view at nine screen sizes, including 200% and 400% zoom, with very long headlines, outlet names and one very long word: nothing cut off, nothing off the screen (PRJ-6235) |

## Browsers

| | Chromium (Chrome, Edge) | Firefox | WebKit (Safari's engine) |
|---|---|---|---|
| All the files above | Every pull request | No | No |
| `devices.e2e.ts` | Every pull request | Weekly | Weekly |

The weekly run is `.github/workflows/devices.yml`. It also runs when the check itself changes, and by hand from the Actions page. On your own machine: `npx playwright install firefox webkit`, then `ALL_BROWSERS=1 npm run test:e2e`.

These are engines on Linux at the size of each device, not real phones. A real iPhone can still differ in fonts, the moving address bar and touch.

## Accessibility exceptions

Any violation fails the run. To let one through for a while, add it to `EXCEPTIONS` in `a11y.e2e.ts` with a ticket, an owner and an expiry date. After that date the test fails again. The list is empty.

## Changing the reference pictures

Pictures are made on the CI machine, because fonts differ between systems. A local run skips the comparison but still checks for text that is cut off.

1. Add the `update-pictures` label to the pull request. The run makes new pictures and then fails on purpose.
2. Download the `browser-tests` artifact and look at each changed picture. The credit, outlet name and lean label must be whole.
3. Commit the files to `e2e/snapshots/` and remove the label.

## Limits

axe finds only part of what can be wrong. It does not replace use with a keyboard and a screen reader (PRJ-6228).
