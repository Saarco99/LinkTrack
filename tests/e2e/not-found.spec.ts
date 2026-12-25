import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { signInAsNewMember } from "./support/member";

const heading = { level: 1, name: "Page not found" } as const;

test("an unknown address shows LinkTrack's own page with a way back", async ({ page }) => {
  const response = await page.goto("/no-such-page");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", heading)).toBeVisible();
  await expect(page).toHaveTitle("Page not found");
  await expect(page.locator('meta[name="robots"]').first()).toHaveAttribute("content", /noindex/);

  await page.getByRole("link", { name: "Go to the home page" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByRole("heading", { level: 1, name: /^Send unreleased tracks/ }),
  ).toBeVisible();
});

test("a missing page in the app keeps the menu readable", async ({ page }) => {
  await signInAsNewMember(page, { ownWorkspace: true });
  await page.goto(`/tracks/${randomUUID()}`);
  await expect(page.getByRole("heading", heading)).toBeVisible();

  // The stock page changed the body's colours, which hid part of the menu.
  const menu = page.getByRole("navigation", { name: "Main" });
  await expect(menu.getByRole("link", { name: "Contacts" })).toBeVisible();
  const bodyColor = () => page.evaluate(() => getComputedStyle(document.body).color);
  const missing = await bodyColor();
  await page.getByRole("link", { name: "Open your dashboard" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole("heading", heading)).toHaveCount(0);
  expect(missing).toBe(await bodyColor());
});
