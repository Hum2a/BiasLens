import { expect, test, type Page } from "@playwright/test";

/** Personal rankings: preview, saved views, links and outlet trust (PRJ-5961, PRJ-5963, PRJ-5964, PRJ-6002). */
const order = (page: Page) => page.locator("[data-river-card] .card__headline").allInnerTexts();

async function openTuner(page: Page) {
  await page.goto("/");
  await expect(page.locator("[data-river-card]").first()).toBeVisible();
  const folded = page.getByRole("button", { name: /^Filters and sorting/ });
  if (await folded.isVisible()) await folded.click();
  await page.locator("#more-filters > summary").click();
  await page.locator("#ranking-tuner > summary").click();
}

test("try new weights, discard them, then use them and share the link", async ({ page, browser }) => {
  await openTuner(page);
  const first = await order(page);
  const buzz = page.locator("#ranking-tuner").getByLabel(/^Buzz/);
  await buzz.fill("100");
  await page.locator("#ranking-tuner").getByLabel(/^Freshness/).fill("0");
  const preview = page.getByRole("region", { name: "Ranking preview" });
  await expect(preview.getByRole("status")).toHaveText(/top \d+ would/);
  await expect(preview.getByRole("heading", { name: "With these weights" })).toBeVisible();
  expect(await order(page)).toEqual(first);

  await preview.getByRole("button", { name: "Discard" }).click();
  await expect(preview).toBeHidden();
  expect(await order(page)).toEqual(first);

  await buzz.fill("100");
  await page.locator("#ranking-tuner").getByLabel(/^Freshness/).fill("0");
  await preview.getByRole("button", { name: "Use this ranking" }).click();
  await expect(page.getByText("With changed weights.")).toBeVisible();
  await page.getByRole("button", { name: "Copy a link to this ranking" }).click();
  const link = await page.locator(".rank-link").innerText();
  expect(new URL(link).search).toMatch(/^\?rank=balanced&w=[a-zA-Z:,\d]+$/);

  // Someone else, with nothing saved, gets the same weights.
  const other = await (await browser.newContext()).newPage();
  const asked = other.waitForRequest((r) => r.url().includes("/api/v1/feed?") && r.url().includes("weights="));
  await other.goto(link);
  expect(decodeURIComponent((await asked).url())).toContain('"virality":1');
  expect(decodeURIComponent((await asked).url())).toContain('"freshness":0');
  await expect(other.getByText("You opened a shared ranking.")).toBeVisible();
  await other.getByRole("button", { name: "Back to my ranking" }).click();
  await expect(other).not.toHaveURL(/rank=/);
  await other.context().close();
});

test("save a view, switch with the preset list, delete it and undo", async ({ page }) => {
  await openTuner(page);
  await page.getByRole("checkbox", { name: /Hide review-risk/ }).check();
  await page.getByRole("button", { name: "Save current view" }).click();
  await page.getByLabel("Saved view name").fill("Calm");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const preset = page.getByLabel("Ranking preset");
  await expect(preset.locator("option:checked")).toHaveText("Calm");
  await preset.selectOption({ label: "Deep dive" });
  await expect(page.getByRole("checkbox", { name: /Hide review-risk/ })).not.toBeChecked();
  await preset.selectOption({ label: "Calm" });
  await expect(page.getByRole("checkbox", { name: /Hide review-risk/ })).toBeChecked();
  await page.getByRole("button", { name: "Delete saved view Calm" }).click();
  await expect(preset.locator("option:checked")).toHaveText("Balanced");
  await page.getByRole("button", { name: /^Undo/ }).click();
  await expect(preset.locator("option", { hasText: "Calm" })).toHaveCount(1);
});

test("trusting an outlet moves its stories and is named as the reader's own", async ({ page }) => {
  await openTuner(page);
  const cards = page.locator("[data-river-card]");
  const names = await cards.locator(".card__source").allInnerTexts();
  const top = names[0]!;
  await page.locator("#outlet-trust > summary").click();
  const row = page.locator(".trust-list li").filter({ hasText: top });
  await expect(row).toContainText("BiasLens's rating");
  await row.getByRole("slider").fill("-20");
  const moved = cards.filter({ hasText: "Your setting, not BiasLens's" }).first();
  await moved.locator("details.why > summary").click();
  await expect(moved.locator(".why__yours")).toBeVisible();
  await expect(page.getByText(/your outlet trust is on$/).first()).toBeVisible();
  await page.reload();
  await expect(page.getByText(/Your setting, not BiasLens's/).first()).toBeAttached();
  await page.evaluate(() => localStorage.removeItem("biaslens_source_trust"));
});

test("the status line opens, names every outlet and stays as it was left", async ({ page }) => {
  await page.goto("/");
  const strip = page.locator(".status-strip");
  await expect(strip.locator("summary")).toContainText("Headlines updated");
  await strip.locator("summary").click();
  await expect(strip.locator("li").first()).toBeVisible();
  await page.reload();
  await expect(strip.locator("li").first()).toBeVisible();
});
