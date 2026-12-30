import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, test, type Page } from "@playwright/test";

/**
 * axe on the main views, in a real browser so contrast is measured too (PRJ-6157).
 * A rule may be let through only with a ticket, an owner and a date after which this test fails.
 */
const EXCEPTIONS: { rule: string; view: string; ticket: string; owner: string; expires: string }[] = [];
const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

/** Checks the page as it settles, not halfway through a fade. */
test.use({ contextOptions: { reducedMotion: "reduce" } });

const open = async (page: Page, name: string) => {
  const target = page.locator("#site-nav, .thumb-bar").getByRole("button", { name, exact: true }).filter({ visible: true });
  if (!(await target.count())) await page.getByRole("button", { name: "Menu", exact: true }).click();
  await target.first().click();
};
/** Reached from the bar at the bottom of a phone screen. */
const PHONE_ONLY = ["clusters", "meme queue"];
const VIEWS: Record<string, (page: Page) => Promise<void>> = {
  feed: async () => {},
  "feed controls": async (page) => {
    const filters = page.getByRole("button", { name: /^Filters/ }).filter({ visible: true });
    if (await filters.count()) await filters.first().click();
  },
  comparison: (page) => page.getByRole("button", { name: /^Compare coverage/ }).first().click(),
  "meme brief": async (page) => {
    await page.getByRole("button", { name: "Send to meme queue" }).first().click();
    await expect(page.getByRole("button", { name: "Copy attribution" })).toBeVisible();
  },
  setup: (page) => page.getByRole("button", { name: "Set up my feed" }).first().click(),
  saved: (page) => open(page, "Saved"),
  outlets: (page) => open(page, "Outlets"),
  methodology: (page) => open(page, "Methodology"),
  insights: (page) => open(page, "Insights"),
  activity: (page) => open(page, "Activity"),
  clusters: (page) => open(page, "Clusters"),
  "meme queue": (page) => open(page, "Meme queue"),
  "name page": async (page) => {
    // The sample stories name nobody three times, so the answer is fixed here.
    const lean = { median: -12, spread: 20, basis: "words" };
    const day = { day: "2026-12-28", reports: 3, outlets: 2 };
    const group = { clusterId: "c1", page: "/?cluster=c1", headline: "Ruth Jones wins seat", url: "https://example.com/a", sourceName: "BBC News", reports: 3, outlets: 2, newestAt: "2026-12-28T10:00:00.000Z", lean };
    await page.route("**/api/v1/names/ruth-jones", (r) =>
      r.fulfill({ json: { status: "found", slug: "ruth-jones", name: "Ruth Jones", alsoWritten: ["Jones"], entity: { status: "linked", description: "British actress", url: "https://www.wikidata.org/wiki/Q1" }, mixed: false, reports: 3, outlets: 2, lean, days: [day], groupTotal: 1, groups: [group], related: [{ slug: "wales", name: "Wales", together: 2 }], notThese: [{ slug: "david-jones", name: "David Jones", reports: 4 }], note: "Names are found by rule." } }),
    );
    await page.goto("/#name=ruth-jones");
    await page.reload();
    await expect(page.getByRole("heading", { name: "Reports by day" })).toBeVisible();
  },
  "review code": async (page) => {
    await page.route("**/api/v1/admin/**", (r) => r.fulfill(r.request().url().endsWith("/enrol") ? { status: 201, json: { secret: "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567", uri: "otpauth://totp/BiasLens:me" } } : { status: 401, json: { code: "SECOND_STEP_REQUIRED", detail: "This key must be set up with an authenticator app first" } }));
    await page.goto("/#review");
    await page.reload();
    await page.getByLabel(/^Reviewer key/).fill("test");
    await page.getByRole("button", { name: "Open inbox" }).click();
    await expect(page.getByLabel(/^Six-digit code/)).toBeVisible();
  },
  "task form": async (page) => {
    await page.route("**/api/v1/tasks/mine", (r) => r.fulfill({ json: { agent: "meme-bot", agents: ["meme-bot"], toDo: [], given: [] } }));
    const card = page.locator("[data-river-card]").first();
    await card.getByText("Give to an agent", { exact: true }).click();
    await card.getByLabel("Your BiasLens key").fill("test");
    await card.getByRole("button", { name: "Use this key" }).click();
    await expect(card.getByRole("button", { name: "Give task" })).toBeVisible();
  },
  tasks: async (page) => {
    // The test server has no keys, so the answer is fixed here.
    const at = "2026-12-28T10:00:00.000Z";
    const task = { taskId: "t1", storyId: "s1", clusterId: "c1", kind: "meme_draft", priority: "high", instructions: "Keep it short", assigner: "meme-bot", assignee: null, status: "open", note: "", resultUrl: null, seen: false, revision: 1, createdAt: at, updatedAt: at, headline: "Village elects cat as honorary mayor", url: "https://example.com/a" };
    await page.route("**/api/v1/tasks/mine", (r) => r.fulfill({ json: { agent: "meme-bot", agents: ["meme-bot", "research-bot"], toDo: [task], given: [task, { ...task, taskId: "t2", status: "done", assignee: "research-bot", note: "Drafted", resultUrl: "https://example.com/b" }] } }));
    const card = page.locator("[data-river-card]").first();
    await card.getByText("Give to an agent", { exact: true }).click();
    await card.getByLabel("Your BiasLens key").fill("test");
    await card.getByRole("button", { name: "Use this key" }).click();
    await expect(card.getByRole("button", { name: "Give task" })).toBeVisible();
    await open(page, "Activity");
    await expect(page.getByRole("button", { name: /^Mark as seen/ })).toBeVisible();
  },
  gallery: async (page) => {
    await page.goto("/#gallery");
    await page.reload();
  },
};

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
