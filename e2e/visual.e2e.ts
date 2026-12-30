import { expect, test, type Page } from "@playwright/test";

/**
 * Story cards and meme briefs at three widths, dark and light, with awkward content (PRJ-6158).
 * Every case checks that the credit and the lean label are whole. The pictures in `snapshots/` are made on
 * the CI machine, because fonts differ between systems, so they are compared only there.
 * To change them: docs/ops/BROWSER_TESTS.md.
 */
const LONG = "Ministers accused of quietly shelving a long-promised review into regional broadband funding after campaigners published correspondence that departments had said did not exist";
const STORIES: Record<string, (item: any) => void> = {
  plain: () => {},
  "long headline": (i) => void (i.headline = LONG),
  "long outlet name": (i) => void (i.sourceName = "The Consolidated Northern Counties Evening Advertiser and Shipping Gazette (Weekend International Edition)"),
  "right-to-left": (i) => Object.assign(i, { headline: "الوزراء يؤجلون مراجعة تمويل الإنترنت في المناطق بعد نشر المراسلات", sourceName: "الجزيرة" }),
  "high risk, strong lean": (i) => Object.assign(i.scores, { risk: 78, bias: -62, biasConfidence: 0.8, leanBasis: "words", memeability: 100 }),
};
const WIDTHS = [320, 768, 1280];

async function open(page: Page, width: number, theme: string, change: (item: any) => void) {
  await page.setViewportSize({ width, height: 4000 }); // tall, so nothing scrolls under the header
  await page.clock.setFixedTime(new Date("2026-12-28T12:30:00Z"));
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: theme as "dark" | "light" });
  await page.route("**/api/v1/feed*", async (route) => {
    const reply = await route.fetch();
    const body = await reply.json();
    if (body.items?.length) {
      body.items = body.items.slice(0, 1);
      change(body.items[0]);
    }
    await route.fulfill({ response: reply, json: body });
  });
  await page.goto("/");
  await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
  await expect(page.locator("[data-river-card]")).toHaveCount(1);
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.fonts.ready);
}

/** Text that is cut off, runs out of its box, or sits outside the card. */
const cutOff = (page: Page, box: string, parts: string[]) =>
  page.evaluate(
    ([box, parts]) => {
      const outer = document.querySelector(box as string)!.getBoundingClientRect();
      return (parts as string[]).flatMap((sel) => {
        const found = [...document.querySelectorAll<HTMLElement>(`${box} ${sel}`)];
        if (!found.length) return [`${sel}: missing`];
        return found.flatMap((el) => {
          const r = el.getBoundingClientRect();
          if (!r.width || !r.height) return [`${sel}: not visible`];
          if (r.left < outer.left - 1 || r.right > outer.right + 1) return [`${sel}: outside the card`];
          for (let e: HTMLElement | null = el; e && e !== document.body; e = e.parentElement) {
            const style = getComputedStyle(e);
            if (style.overflowX !== "visible" && style.display !== "inline" && e.scrollWidth > e.clientWidth + 1 && style.overflowX !== "auto") return [`${sel}: cut off`];
            if (style.overflowY === "hidden" && e.scrollHeight > e.clientHeight + 1) return [`${sel}: cut off at the bottom`];
          }
          return [];
        });
      });
    },
    [box, parts] as const,
  );

const compare = async (page: Page, target: string, name: string) => {
  if (!process.env.VISUAL_COMPARE) return;
  await page.addStyleTag({ content: ".thumb-bar, .site-header { display: none !important }" });
  // On a whole pixel, so a change of height above it does not blur its edges differently.
  await page.locator(target).first().evaluate((el: HTMLElement) => {
    const { top } = el.getBoundingClientRect();
    el.style.marginTop = `${parseFloat(getComputedStyle(el).marginTop) + Math.ceil(top) - top}px`;
  });
  await expect(page.locator(target).first()).toHaveScreenshot(`${name.replace(/[^a-z0-9]+/g, "-")}.png`, { maxDiffPixelRatio: 0.002 });
};

for (const theme of ["dark", "light"])
  for (const width of WIDTHS) {
    for (const [name, change] of Object.entries(STORIES))
      test(`card: ${name}, ${width}, ${theme}`, async ({ page }) => {
        await open(page, width, theme, change);
        expect(await cutOff(page, "[data-river-card]", [".card__source", ".card__headline", ".card__spectrum-note", ".card__spectrum-note strong", ".card__scores"])).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
        await compare(page, "[data-river-card]", `card-${name}-${width}-${theme}`);
      });
    if (width !== 768)
      test(`meme brief: ${width}, ${theme}`, async ({ page }) => {
        await open(page, width, theme, () => {});
        await page.getByRole("button", { name: "Send to meme queue" }).click();
        const credit = page.locator("li", { hasText: "Attribution:" });
        await expect(credit).toBeVisible();
        const panel = page.locator("section.panel", { has: page.getByRole("button", { name: "Copy attribution" }) }).first();
        await panel.evaluate((el) => el.setAttribute("data-brief", ""));
        expect(await cutOff(page, "[data-brief]", ["code", ".caption-option"])).toEqual([]);
        await compare(page, "[data-brief]", `brief-${width}-${theme}`);
      });
  }
