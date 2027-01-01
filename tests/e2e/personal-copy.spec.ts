import { expect, test } from "@playwright/test";

// Runs against the instance without a licence: a personal copy (ADR 0005). It
// has ALLOW_SIGNUP and PLANS_ENABLED on, which do not count there.
test.describe.configure({ mode: "serial" });

const PERSONAL_COPY_MESSAGE =
  "This LinkTrack server has room for one account, and it is taken. To get your own account, sign up at linktrack.app.";

test("the first visitor signs up and gets everything in Basic", async ({ page }) => {
  await page.goto("/sign-up");
  await page.getByLabel("Artist or display name").fill("Nova Lights");
  await page.getByLabel("Email").fill("nova.lights@example.com");
  await page.getByLabel("Password").fill("correct-horse-battery-staple");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  // No plans here: no Plan link, and the look editor points to linktrack.app.
  await expect(page.getByRole("link", { name: "Plan", exact: true })).toHaveCount(0);
  // Nor a word of artist pages, which are off here.
  await expect(page.getByRole("link", { name: "Artist page" })).toHaveCount(0);
  await page.goto("/settings/look");
  await expect(
    page.getByText("On your own server, your listeners see the LinkTrack look."),
  ).toBeVisible();
});

test("a second visitor is told this copy has room for one account", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/sign-up");
  await expect(page.getByRole("status").filter({ hasText: PERSONAL_COPY_MESSAGE })).toBeVisible();
  await expect(page.getByRole("button", { name: "Create account" })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("personal-copy-sign-up-phone.png") });
});

test("the plans page does not exist and is not linked", async ({ page }) => {
  // Streamed pages answer 200 and then show the not-found page, as elsewhere.
  await page.goto("/plans");
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await page.goto("/features");
  await expect(page.getByRole("link", { name: "Features" }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Plans" })).toHaveCount(0);
  const sitemap = await (await page.request.get("/sitemap.xml")).text();
  expect(sitemap).toContain("/features</loc>");
  expect(sitemap).not.toContain("/plans");
});

test("without a launch video file, the home page shows none", async ({ page }) => {
  // goto waits for the load event, so the streamed parts of the page are in.
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator("video")).toHaveCount(0);
  expect((await page.request.get("/launch/video")).status()).toBe(404);
});

test("while artist pages are off, their addresses do not exist", async ({ page }) => {
  const response = await page.goto("/@nova");
  expect(response?.status()).toBe(404);
  // The app's own page, as for every address without a page.
  await expect(page.getByRole("link", { name: "Open your dashboard" })).toBeVisible();
});
