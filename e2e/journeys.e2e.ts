import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

/** The things a reader comes to do, in a real browser, on desktop and phone (PRJ-6154). */
const cards = (page: Page) => page.locator("[data-river-card]");
const comparable = (page: Page) => cards(page).filter({ has: page.getByRole("button", { name: /^Compare coverage/ }) }).first();
const comparison = (page: Page) => page.locator(".cluster-panel");

async function openComparison(page: Page) {
  await page.goto("/");
  await comparable(page).getByRole("button", { name: /^Compare coverage/ }).click();
  await expect(comparison(page)).toBeVisible();
}
async function openShare(page: Page) {
  await openComparison(page);
  await comparison(page).getByText("Share this story").click();
}

test.beforeEach(async ({ context, browserName }) => {
  if (browserName === "chromium") await context.grantPermissions(["clipboard-read", "clipboard-write"]);
});

test("the river credits every story and links to the outlet", async ({ page }) => {
  await page.goto("/");
  await expect(cards(page).first()).toBeVisible();
  for (const card of await cards(page).all()) {
    await expect(card.locator(".card__source")).not.toBeEmpty();
    await expect(card.locator(".card__headline a")).toHaveAttribute("href", /^https?:\/\//);
    await expect(card.getByText("estimate, not a verdict")).toBeVisible();
  }
});

test("compare how outlets worded one story", async ({ page }) => {
  await openComparison(page);
  const panel = comparison(page);
  await expect(panel.getByRole("heading", { level: 2 })).toBeFocused();
  expect(await panel.locator('[data-tour="headlines"] a').count()).toBeGreaterThan(1);
  await expect(panel.getByRole("heading", { name: "Named by some, not by others" })).toBeVisible();
  await panel.getByRole("button", { name: "Close coverage comparison" }).click();
  await expect(panel).toBeHidden();
});

test("see which words judge, with the original kept beside the plainer version", async ({ page }) => {
  const original = "Studio boss slams rivals after shocking finale";
  await page.route("**/api/v1/feed*", async (route) => {
    const reply = await route.fetch();
    const body = await reply.json();
    for (const i of body.items ?? []) if (i.otherHeadlines?.length) i.otherHeadlines[0].headline = original;
    await route.fulfill({ response: reply, json: body });
  });
  await openComparison(page);
  const row = comparison(page).locator("td", { hasText: original });
  await row.getByText("Look at the wording (2)").click();
  await expect(row.locator("mark")).toHaveText(["slams", "shocking"]);
  await expect(row).toContainText("Studio boss criticises rivals after finale");
  await expect(row.getByRole("link", { name: original })).toBeVisible();
  await expect(row.getByRole("listitem")).toHaveCount(2);
});

test("a shared link opens the same story", async ({ page }) => {
  await openShare(page);
  const headline = await comparison(page).getByRole("heading", { level: 2 }).innerText();
  await comparison(page).getByRole("button", { name: "Copy link" }).click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toMatch(/\/story\/cl_/);
  await page.goto(new URL(link).pathname);
  await expect(comparison(page).getByRole("heading", { level: 2 })).toHaveText(headline);
});

test("the share picture downloads, and its text names the outlets counted", async ({ page }) => {
  await openShare(page);
  const download = page.waitForEvent("download");
  await comparison(page).getByRole("button", { name: "Download picture" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.png$/);
  expect(readFileSync(await file.path()).subarray(1, 4).toString()).toBe("PNG");
  await comparison(page).getByRole("button", { name: "Copy picture text" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\d+ outlets/);
});

test("see why a story ranks where it does", async ({ page }) => {
  await page.goto("/");
  const why = cards(page).first().locator("details.why");
  await why.getByText("Why this order?").click();
  await expect(why.locator(".why__row").first()).toBeVisible();
  await expect(why.locator(".why__text")).not.toBeEmpty();
});

test("a picked meme caption is copied with its credit", async ({ page }) => {
  await page.goto("/");
  const card = cards(page).filter({ has: page.getByRole("button", { name: "Send to meme queue" }) }).first();
  await card.getByRole("button", { name: "Send to meme queue" }).click();
  await page.getByRole("button", { name: "Copy picked caption + credit" }).click();
  const caption = await page.evaluate(() => navigator.clipboard.readText());
  const credit = await page.locator("li", { hasText: "Attribution:" }).locator("code").innerText();
  expect(credit.length).toBeGreaterThan(5);
  expect(caption).toContain(credit);
  await page.getByRole("button", { name: "Copy meme queue packet" }).click();
  await expect(page.getByRole("button", { name: "Context packet copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(credit);
});

test("report a problem, then find the report on the Saved page", async ({ page }) => {
  await page.goto("/");
  const card = cards(page).first();
  const headline = await card.locator(".card__headline").innerText();
  await card.getByText("Report a problem").click();
  await card.getByLabel("What is wrong?").selectOption({ index: 1 });
  await card.getByRole("button", { name: "Send report" }).click();
  await expect(card.getByText(/^Report sent/)).toBeVisible();
  const saved = page.getByRole("button", { name: /^Saved( \d+)?$/ });
  if (!(await saved.first().isVisible())) await page.getByRole("button", { name: "Menu" }).click();
  await saved.filter({ visible: true }).first().click();
  await expect(page.getByText(/^Waiting for review/)).toBeVisible();
  await expect(page.locator("li", { hasText: headline }).first()).toBeVisible();
});

test("see, download and delete what the browser keeps", async ({ page }) => {
  await page.goto("/");
  await cards(page).first().getByRole("button", { name: /^Save: / }).click();
  const saved = page.getByRole("button", { name: /^Saved( \(\d+\))?$/ });
  if (!(await saved.first().isVisible())) await page.getByRole("button", { name: "Menu" }).click();
  await saved.filter({ visible: true }).first().click();
  await page.getByText("Your data in this browser").click();
  const file = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download my data" }).click();
  expect(JSON.parse(readFileSync(await (await file).path(), "utf8")).data.biaslens_saved).toHaveLength(1);
  await page.getByRole("button", { name: "Delete my data" }).click();
  await page.getByRole("button", { name: "Delete everything" }).click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("biaslens_saved") ?? "[]").length)).toBe(0);
});

test("set up the feed, reload, and the choice is kept", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Set up my feed" }).first().click();
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("checkbox", { name: /I make memes/ }).uncheck();
  await page.getByRole("button", { name: "Save and finish" }).click();
  await expect(page.getByRole("button", { name: "Send to meme queue" })).toHaveCount(0);
  await page.reload();
  await expect(cards(page).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Send to meme queue" })).toHaveCount(0);
});

test("a failed load says so and recovers on retry", async ({ page }) => {
  await page.route("**/api/v1/feed*", (route) => route.fulfill({ status: 500, contentType: "application/json", body: '{"code":"INTERNAL","detail":"Test failure"}' }));
  await page.goto("/");
  const retry = page.getByRole("button", { name: "Try again" });
  await expect(retry).toBeVisible();
  await page.unroute("**/api/v1/feed*");
  await retry.click();
  await expect(cards(page).first()).toBeVisible();
});

test("the page does not jump while it loads", async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).shift = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as any[]) if (!e.hadRecentInput) (window as any).shift += e.value;
    }).observe({ type: "layout-shift", buffered: true });
  });
  await page.route("**/api/v1/feed*", async (route) => {
    await new Promise((r) => setTimeout(r, 400));
    await route.continue();
  });
  await page.goto("/");
  await expect(cards(page).first()).toBeVisible();
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => (window as any).shift)).toBeLessThan(0.05);
});

for (const reducedMotion of ["no-preference", "reduce"] as const)
  test(`an update shows what is new and what moved (motion: ${reducedMotion})`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion });
    await page.setViewportSize({ width: page.viewportSize()!.width, height: 2400 }); // tall, so cards are on screen
    await page.clock.install();
    let updated = false;
    let fresh = "";
    let moved = "";
    await page.route("**/api/v1/feed*", async (route) => {
      const reply = await route.fetch();
      const body = await reply.json();
      // First without its last story, then with that story on top.
      const last = body.items.pop();
      fresh = last.clusterId;
      moved = body.items[0].clusterId;
      if (updated) body.items.unshift(last);
      await route.fulfill({ response: reply, json: body });
    });
    await page.goto("/");
    await expect(cards(page).first()).toBeVisible();
    await page.evaluate(() => {
      (window as any).ran = [];
      document.addEventListener("animationstart", (e) => (window as any).ran.push(e.animationName));
    });
    updated = true;
    await page.clock.runFor(46_000);
    const first = page.locator(`[data-story="${fresh}"]`);
    await expect(first.getByText("New", { exact: true })).toBeVisible();
    await expect(page.locator(`[data-story="${moved}"]`).getByText("New", { exact: true })).toHaveCount(0);
    const ran = () => page.evaluate(() => [...new Set((window as any).ran)].filter((n) => n === "insert" || n === "reorder").sort());
    // A busy machine can start an animation late, so wait for them. To show there are none, a fixed wait is all we can do.
    if (reducedMotion === "reduce") {
      await page.waitForTimeout(400);
      expect(await ran()).toEqual([]);
    } else await expect.poll(ran).toEqual(["insert", "reorder"]);
  });

test("a reviewer key with a second step asks for a code, then opens the inbox", async ({ page }) => {
  const sent: string[] = [];
  await page.route("**/api/v1/admin/**", (r) => {
    const req = r.request();
    if (req.url().endsWith("/admin/session")) {
      const ok = req.postDataJSON().code === "123456";
      return r.fulfill(ok ? { status: 201, json: { session: "s1" } } : { status: 401, json: { detail: "That code is wrong, too old or already used" } });
    }
    const session = req.headers()["x-biaslens-session"];
    if (!session) return r.fulfill({ status: 401, json: { code: "SECOND_STEP_REQUIRED", detail: "This key needs a code from your authenticator app" } });
    sent.push(session);
    if (req.url().endsWith("/admin/meme-watch")) return r.fulfill({ json: { funnel: { days: 30, made: 0, posted: 0, didWell: 0, reports: 0, withheld: 0 }, spikes: [], alerts: [], templates: [], partial: false, reviewersReached: 1 } });
    return r.fulfill({ json: { total: 0, late: 0, byKind: { lean: 0, safety: 0, merge: 0 }, items: [], accuracy: [] } });
  });
  await page.goto("/#review");
  await page.getByLabel(/^Reviewer key/).fill("test");
  await page.getByRole("button", { name: "Open inbox" }).click();
  const code = page.getByLabel(/^Six-digit code/);
  await code.fill("000000");
  await page.getByRole("button", { name: "Check code" }).click();
  await expect(page.getByRole("alert")).toHaveText(/already used/);
  await code.fill("123456");
  await page.getByRole("button", { name: "Check code" }).click();
  await expect(code).toBeHidden();
  await expect(page.getByRole("button", { name: "Load again" })).toBeVisible();
  expect(sent[0]).toBe("s1");
});
