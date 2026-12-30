import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, test } from "@playwright/test";
import { PHONE_ONLY, VIEWS } from "./views";

/**
 * axe on the main views, in a real browser so contrast is measured too (PRJ-6157).
 * A rule may be let through only with a ticket, an owner and a date after which this test fails.
 */
const EXCEPTIONS: { rule: string; view: string; ticket: string; owner: string; expires: string }[] = [];
const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

/** Checks the page as it settles, not halfway through a fade. */
test.use({ contextOptions: { reducedMotion: "reduce" } });

for (const scheme of ["dark", "light"] as const)
  for (const [view, go] of Object.entries(VIEWS))
    test(`${view}, ${scheme}`, async ({ page, isMobile }) => {
      test.skip(!isMobile && PHONE_ONLY.includes(view), "phone navigation");
      await page.emulateMedia({ reducedMotion: "reduce", colorScheme: scheme });
      await page.goto("/");
      await page.evaluate((s) => document.documentElement.setAttribute("data-theme", s), scheme);
      await expect(page.locator("[data-river-card]").first()).toBeVisible();
      await go(page);
      await page.evaluate((s) => document.documentElement.setAttribute("data-theme", s), scheme);
      // The bars that stay on screen cover whatever is behind them at this scroll position. A reader can scroll it clear.
      await page.addStyleTag({ content: ".thumb-bar, .site-header { position: static !important }" });
      await page.waitForTimeout(400);
      await page.evaluate(axe);
      const found = await page.evaluate(async () => {
        const r = await (window as any).axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] });
        return r.violations.map((v: any) => ({ rule: v.id, impact: v.impact, where: v.nodes.slice(0, 4).map((n: any) => `${n.target.join(" ")} ${n.any[0]?.message ?? ""}`) }));
      });
      const today = new Date().toISOString().slice(0, 10);
      const allowed = EXCEPTIONS.filter((e) => e.view === view && e.expires >= today).map((e) => e.rule);
      expect(found.filter((v: { rule: string }) => !allowed.includes(v.rule))).toEqual([]);
    });

/** Pages made by the server, or plain files, outside the app. */
test("server-made pages pass too, at 320px, in both themes", async ({ page, isMobile }) => {
  test.skip(!isMobile, "one narrow size is enough");
  const { items } = await (await page.request.get("/api/v1/stories?limit=1")).json();
  const found: unknown[] = [];
  await page.setViewportSize({ width: 320, height: 700 });
  for (const path of ["/accessibility.html", "/bot", "/status", "/sources/bbc-news", `/story/${items[0].story.id}`, `/briefing/${items[0].cluster.id}`])
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      const res = await page.goto(path);
      expect(res!.status(), path).toBe(200);
      expect(await page.title(), path).not.toBe("");
      // axe takes a page with no background of its own to be white, even in dark mode.
      await page.evaluate(() => {
        document.documentElement.style.background = "Canvas";
        for (const bar of document.querySelectorAll<HTMLElement>(".thumb-bar, .site-header")) bar.style.position = "static";
      });
      await page.evaluate(axe);
      const bad = await page.evaluate(async () => {
        const r = await (window as any).axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] });
        const wide = document.documentElement.scrollWidth > innerWidth + 1 ? [`${document.documentElement.scrollWidth}px wide`] : [];
        return [...r.violations.map((v: any) => `${v.id}: ${v.nodes[0].target.join(" ")}`), ...wide];
      });
      if (bad.length) found.push({ path, colorScheme, bad });
    }
  expect(found).toEqual([]);
});
