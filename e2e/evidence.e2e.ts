import { expect, test } from "@playwright/test";

/** Why a story was grouped and scored, and headline contrasts (PRJ-6003, PRJ-5970). */
test("the evidence panel opens, links out, and closes with Escape back to its button", async ({ page }) => {
  await page.goto("/");
  const card = page.locator("[data-river-card]").first();
  await expect(card).toBeVisible();
  await card.locator(".why > summary").click();
  const button = card.getByRole("button", { name: "How this was decided" });
  await button.click();
  const panel = page.getByRole("dialog", { name: "How this was decided" });
  await expect(panel.getByRole("heading", { name: "Why these headlines are together" })).toBeVisible();
  await expect(panel.getByText(/Rule: same-event/)).toBeVisible();
  for (const link of await panel.getByRole("link").all()) expect(await link.getAttribute("href")).toMatch(/^https?:\/\//);
  await expect(panel.getByText("no person has checked it")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(button).toBeFocused();
});

test("the evidence panel shows both sides of a disputed count (PRJ-5645)", async ({ page }) => {
  const voice = (sourceName: string, quote: string) => ({ storyId: sourceName, sourceId: sourceName, sourceName, publishedAt: null, quote });
  await page.route("**/api/v1/clusters/*/evidence*", async (route) => {
    const real = await (await route.fetch()).json();
    await route.fulfill({
      json: {
        ...real,
        consensus: {
          version: "consensus-v1",
          outlets: 2,
          agreed: [{ statement: "1 person killed", outlets: [voice("BBC News", "One person killed"), voice("The Guardian", "one killed")] }],
          disputed: [
            { kind: "figure", about: "injured", latest: 6, values: [{ value: 5, qualifier: null, outlets: [voice("BBC News", "five injured")] }, { value: 6, qualifier: "at least", outlets: [voice("Al Jazeera", "at least six injured")] }] },
            { kind: "claim", statement: "Council approved the tunnel", saysSo: [voice("BBC News", "")], saysNot: [{ ...voice("Sky News", ""), deniedBy: "the mayor" }] },
          ],
          note: "Worked out by rule.",
        },
      },
    });
  });
  await page.goto("/");
  const card = page.locator("[data-river-card]").first();
  await card.locator(".why > summary").click();
  await card.getByRole("button", { name: "How this was decided" }).click();
  const panel = page.getByRole("dialog", { name: "How this was decided" });
  await expect(panel.getByRole("heading", { name: "Where outlets differ" })).toBeVisible();
  await expect(panel.getByText("5, says BBC News.")).toBeVisible();
  await expect(panel.getByText("at least 6, says Al Jazeera (most recent report).")).toBeVisible();
  await expect(panel.getByText("Denied by the mayor, reports Sky News.")).toBeVisible();
  await expect(panel.getByRole("heading", { name: "What outlets agree on" })).toBeVisible();
});

test("insights shows headline contrasts, or says there are none", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("[data-river-card]").first()).toBeVisible();
  const menu = page.getByRole("button", { name: "Menu" });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole("button", { name: "Insights", exact: true }).click();
  const section = page.getByRole("region", { name: "Same story, different tone" });
  await expect(section.getByText(/Tone gap|No clear differences/).first()).toBeVisible();
});
