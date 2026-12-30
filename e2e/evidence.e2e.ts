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

test("insights shows headline contrasts, or says there are none", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("[data-river-card]").first()).toBeVisible();
  const menu = page.getByRole("button", { name: "Menu" });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole("button", { name: "Insights", exact: true }).click();
  const section = page.getByRole("region", { name: "Same story, different tone" });
  await expect(section.getByText(/Tone gap|No clear differences/).first()).toBeVisible();
});
