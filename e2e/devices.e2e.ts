import { expect, test, type Page } from "@playwright/test";
import { cutOff, sticksOut } from "./layout";
import { PHONE_ONLY, VIEWS } from "./views";

/**
 * Every view at common screen sizes, with very long headlines and outlet names: nothing may be cut off or run off the screen
 * (PRJ-6235). Runs in Chromium with the other tests, and in Firefox and WebKit every week with `ALL_BROWSERS=1`.
 */
const SIZES: Record<string, [width: number, height: number]> = {
  "small phone, or 1280 px at 400% zoom": [320, 568],
  "iPhone SE": [375, 667],
  "large phone": [430, 932],
  "phone on its side": [844, 390],
  "1280 px laptop at 200% zoom": [640, 360],
  "small tablet": [768, 1024],
  "tablet on its side": [1180, 820],
  laptop: [1366, 768],
  "large screen": [1920, 1080],
};
const LONG_HEADLINE = "Ministers accused of quietly shelving a long-promised review into regional broadband funding after campaigners published correspondence that departments had said did not exist";
const LONG_OUTLET = "The Consolidated Northern Counties Evening Advertiser and Shipping Gazette (Weekend International Edition)";
const ONE_WORD = "Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch";

/** Every second story gets long text, and one a word that cannot be broken at a space. */
const stretch = (value: any, seen = { n: 0 }): any => {
  if (Array.isArray(value)) return value.map((v) => stretch(v, seen));
  if (!value || typeof value !== "object") return value;
  const out: any = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, stretch(v, seen)]));
  if (typeof out.sourceName === "string" && seen.n++ % 2 === 0) {
    out.sourceName = LONG_OUTLET;
    for (const key of ["headline", "title"]) if (typeof out[key] === "string") out[key] = seen.n % 3 === 0 ? `${ONE_WORD} ${LONG_HEADLINE}` : LONG_HEADLINE;
  }
  return out;
};

async function start(page: Page, [width, height]: [number, number]) {
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route(/\/api\/v1\/(feed|stories|clusters|sources|rank)/, async (route) => {
    const reply = await route.fetch();
    if (!(reply.headers()["content-type"] ?? "").includes("json")) return route.fulfill({ response: reply });
    await route.fulfill({ response: reply, json: stretch(await reply.json()) });
  });
  await page.goto("/");
  await expect(page.locator("[data-river-card]").first()).toBeVisible();
}

for (const view of Object.keys(VIEWS))
  test(`${view}: whole at every screen size`, async ({ page }) => {
    test.setTimeout(120_000);
    const wrong: Record<string, string[]> = {};
    // Opened on a phone or on a wide screen, as a reader would, then resized. Some views are only in the phone menu.
    for (const phone of PHONE_ONLY.includes(view) ? [true] : [true, false]) {
      const sizes = Object.entries(SIZES).filter(([, [w]]) => w < 700 === phone);
      await start(page, sizes[0]![1]);
      await VIEWS[view]!(page);
      for (const [name, [width, height]] of sizes) {
        await page.setViewportSize({ width, height });
        await page.waitForTimeout(150);
        const found = [...(await sticksOut(page)), ...(await cutOff(page))];
        if (found.length) wrong[name] = found;
      }
    }
    expect(wrong).toEqual({});
  });
