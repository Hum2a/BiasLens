import { expect, type Page } from "@playwright/test";

/** Every view, and how a reader gets there from the front page. */
const open = async (page: Page, name: string) => {
  const target = page.locator("#site-nav, .thumb-bar").getByRole("button", { name, exact: true }).filter({ visible: true });
  if (!(await target.count())) await page.getByRole("button", { name: "Menu", exact: true }).click();
  await target.first().click();
};
/** Reached from the bar at the bottom of a phone screen. */
export const PHONE_ONLY = ["clusters", "meme queue"];
export const VIEWS: Record<string, (page: Page) => Promise<void>> = {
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
      r.fulfill({ json: { status: "found", slug: "ruth-jones", name: "Ruth Jones", alsoWritten: ["Jones"], entity: { status: "linked", description: "British actress", url: "https://www.wikidata.org/wiki/Q1" }, mixed: false, reports: 3, outlets: 2, lean, days: [day], tone: {
        headlines: 3, good: 1, bad: 1, neither: 1,
        bySource: [{ sourceId: "a", sourceName: "Outlet A", headlines: 2, good: 1, bad: 0, neither: 1 }, { sourceId: "b", sourceName: "Outlet B", headlines: 1, good: 0, bad: 1, neither: 0 }],
        evidence: [{ light: "bad", because: "slams", headline: "Mayor slams Ruth Jones over budget", url: "https://example.org/1", sourceName: "Outlet B", at: "2026-12-28T09:00:00Z" }, { light: "good", because: "wins", headline: "Ruth Jones wins science prize", url: "https://example.org/2", sourceName: "Outlet A", at: "2026-12-28T08:00:00Z" }],
        note: "How headlines put this name, not what anyone thinks of it. Read by rule from headlines alone, so some are missed. English only.",
      },
      groupTotal: 1, groups: [group], related: [{ slug: "wales", name: "Wales", together: 2 }], notThese: [{ slug: "david-jones", name: "David Jones", reports: 4 }], note: "Names are found by rule." } }),
    );
    await page.goto("/#name=ruth-jones");
    await page.reload();
    await expect(page.getByRole("heading", { name: "Reports by day" })).toBeVisible();
  },
  "review code": async (page) => {
    await page.route("**/api/v1/admin/**", (r) => r.fulfill(r.request().url().endsWith("/enrol") ? { status: 201, json: { secret: "ABCD2345", uri: "otpauth://totp/BiasLens:me" } } : { status: 401, json: { code: "SECOND_STEP_REQUIRED", detail: "This key must be set up with an authenticator app first" } }));
    await page.goto("/#review");
    await page.reload();
    await page.getByLabel(/^Reviewer key/).fill("test");
    await page.getByRole("button", { name: "Open inbox" }).click();
    await expect(page.getByLabel(/^Six-digit code/)).toBeVisible();
  },
  "memes to watch": async (page) => {
    const at = "2026-12-28T10:00:00.000Z";
    await page.route("**/api/v1/admin/**", (r) =>
      r.fulfill({ json: r.request().url().includes("meme-watch")
        ? { version: "meme-spikes-v1", generatedAt: at, funnel: { days: 30, made: 40, posted: 22, didWell: 3, reports: 4, withheld: 2 }, partial: false, reviewersReached: 0,
            spikes: [{ clusterId: "c1", level: "critical", headline: "Village elects cat as honorary mayor", reasons: ["2 reports and 6 memes posted in the last day"], lastHour: { made: 0, posted: 1, reported: 1 }, lastDay: { made: 2, posted: 6, reported: 2 } }],
            alerts: [{ at, clusterId: "c1", level: "critical", reasons: ["2 reports and 6 memes posted in the last day"], told: 0 }],
            templates: [{ templateId: "headline-remix", memes: 20, withheld: 6, onReportedStories: 2, risk: 29, level: "raised" }, { templateId: "tier-list", memes: 2, withheld: 0, onReportedStories: 0, risk: null, level: "too_few" }] }
        : { total: 0, late: 0, byKind: { safety: 0, grouping: 0, merge: 0, lean: 0 }, items: [], accuracy: [] } }));
    await page.goto("/#review");
    await page.reload();
    await page.getByLabel(/^Reviewer key/).fill("test");
    await page.getByRole("button", { name: "Open inbox" }).click();
    await expect(page.getByText("Memes to watch (1, 1 urgent)")).toBeVisible();
    await expect(page.getByRole("table", { name: "Risk by meme template" })).toBeVisible();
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
