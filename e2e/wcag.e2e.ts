import { expect, test, type Page } from "@playwright/test";
import { PHONE_ONLY, VIEWS } from "./views";

/** WCAG 2.2 AA points that axe cannot check (PRJ-6228). The full audit is in docs/ops/WCAG_AUDIT.md. */
const load = async (page: Page, view: string) => {
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
  await page.goto("/");
  await expect(page.locator("[data-river-card]").first()).toBeVisible();
  await VIEWS[view]!(page);
  await page.waitForTimeout(300);
};

/** Text or controls that stick out of the screen, unless they sit in a box that scrolls by itself. */
const sticksOut = (page: Page) =>
  page.evaluate(() => {
    const wide = document.documentElement.clientWidth;
    const out: string[] = [];
    if (document.documentElement.scrollWidth > wide + 1) out.push(`page is ${document.documentElement.scrollWidth}px wide`);
    for (const el of document.querySelectorAll<HTMLElement>("a, button, input, select, textarea, summary, p, h1, h2, h3, h4, li, label")) {
      const r = el.getBoundingClientRect();
      if (!r.width || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || r.right <= wide + 1) continue;
      let box = el.parentElement;
      while (box && !/auto|scroll/.test(getComputedStyle(box).overflowX)) box = box.parentElement;
      if (!box || box === document.body || box === document.documentElement) out.push(`${el.tagName} "${(el.textContent ?? "").trim().slice(0, 40)}" ends at ${Math.round(r.right)}px`);
    }
    return out.slice(0, 8);
  });

/** Text cut off by a box of fixed size. */
const cutOff = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>("a, button, p, h1, h2, h3, h4, li, label, summary, span, strong, td, th, dd, dt")) {
      const s = getComputedStyle(el);
      if (!el.checkVisibility({ visibilityProperty: true }) || !(el.textContent ?? "").trim() || el.clientHeight < 2 || el.clientWidth < 2) continue;
      if (/hidden|clip/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 3) out.push(`${el.tagName}.${el.className} "${el.textContent!.trim().slice(0, 40)}" needs ${el.scrollHeight}px, has ${el.clientHeight}px`);
      else if (/hidden|clip/.test(s.overflowX) && el.scrollWidth > el.clientWidth + 3) out.push(`${el.tagName}.${el.className} "${el.textContent!.trim().slice(0, 40)}" needs ${el.scrollWidth}px across, has ${el.clientWidth}px`);
    }
    return out.slice(0, 8);
  });

test("a Welsh headline is marked as Welsh (3.1.2)", async ({ page }) => {
  await page.route("**/api/v1/feed*", async (route) => {
    const real = await (await route.fetch()).json();
    real.items[0].language = "cy";
    await route.fulfill({ json: real });
  });
  await page.goto("/");
  const headlines = page.locator(".card__headline");
  await expect(headlines.first()).toHaveAttribute("lang", "cy");
  await expect(headlines.nth(1)).not.toHaveAttribute("lang");
});

test("the lean bar, the current page and the lean of each chart bar show without colour (1.4.1, 1.4.11)", async ({ page, isMobile }) => {
  test.skip(isMobile, "one size is enough");
  await page.emulateMedia({ forcedColors: "active" });
  await page.goto("/");
  await expect(page.locator("[data-river-card]").first()).toBeVisible();
  const line = (selector: string) => page.locator(selector).first().evaluate((el) => parseFloat(getComputedStyle(el).borderTopWidth));
  expect(await line("#site-nav [aria-current=page]")).toBeGreaterThan(2);
  expect(await line(".spectrum__track")).toBeGreaterThan(0);
  await page.locator("#site-nav").getByRole("button", { name: "Insights", exact: true }).click();
  await expect(page).toHaveTitle("Insights | BiasLens");
  const bars = page.getByRole("img", { name: /^River pulse/ });
  await expect(bars.locator('rect[fill="url(#pulse-left)"]').first()).toBeVisible();
  await expect(bars.locator("pattern")).toHaveCount(2);
});

for (const view of Object.keys(VIEWS)) {
  test(`${view}: fits 320px and wider text spacing (1.4.10, 1.4.12)`, async ({ page, isMobile }) => {
    test.skip(!isMobile, "one narrow size is enough");
    await page.setViewportSize({ width: 320, height: 640 });
    await load(page, view);
    expect(await sticksOut(page)).toEqual([]);
    await page.addStyleTag({ content: "* { line-height: 1.5 !important; letter-spacing: .12em !important; word-spacing: .16em !important } p { margin-bottom: 2em !important }" });
    await page.waitForTimeout(200);
    expect(await sticksOut(page)).toEqual([]);
    expect(await cutOff(page)).toEqual([]);
  });

  test(`${view}: focus is visible, never covered and never stuck (2.1.2, 2.4.7, 2.4.11)`, async ({ page, isMobile }) => {
    test.skip(!isMobile && PHONE_ONLY.includes(view), "phone navigation");
    await load(page, view);
    const found: string[] = [];
    const seen = new Set<string>();
    let still = 0;
    for (let i = 0; i < 70; i++) {
      await page.keyboard.press("Tab");
      const at = await page.evaluate(async () => {
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const el = document.activeElement as HTMLElement | null;
        if (!el || el === document.body) return null;
        const all = [...document.querySelectorAll("*")];
        const name = `${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 40)}"`;
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        const ring = (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) >= 1) || s.boxShadow !== "none";
        // Covered only if every sampled point belongs to something else.
        const points = [0.1, 0.5, 0.9].flatMap((x) => [0.1, 0.5, 0.9].map((y) => [r.left + r.width * x, r.top + r.height * y] as const)).filter(([x, y]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight);
        const free = points.some(([x, y]) => { const top = document.elementFromPoint(x, y); return !!top && (el.contains(top) || top.contains(el) || !!(el as HTMLInputElement).labels && [...(el as HTMLInputElement).labels!].some((l) => l.contains(top))); });
        return { id: String(all.indexOf(el)), name, ring, free, size: r.width * r.height };
      });
      if (!at) break;
      still = seen.has(at.id) ? still + 1 : 0;
      seen.add(at.id);
      if (!at.ring) found.push(`no focus ring: ${at.name}`);
      if (!at.free && at.size > 0) found.push(`covered: ${at.name}`);
    }
    expect([...new Set(found)]).toEqual([]);
    expect(seen.size, "Tab moves on").toBeGreaterThan(2);
  });
}
