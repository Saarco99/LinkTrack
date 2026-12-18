import { expect, test } from "@playwright/test";
import { emailOf, setPlatformAccess } from "./support/admin";
import { canReachDatabase, signInAsNewMember } from "./support/member";

// Named to sort after auth.spec.ts: the suite runs files in order, and that
// spec needs an empty instance so its first visitor may still sign up.

test.skip(!canReachDatabase, "needs the e2e database");

// The app's shell streams before the access check, so a refusal is the
// not-found page with a 200 status. The code is public: hiding that /admin
// exists is not the goal; showing nothing of it is.
const NOT_FOUND = "This page could not be found.";

test("the admin area is invisible to artists", async ({ page }) => {
  await signInAsNewMember(page);
  await expect(page.getByRole("link", { name: "Admin" })).toHaveCount(0);
  await page.goto("/admin");
  await expect(page.getByText(NOT_FOUND)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Admin" })).toHaveCount(0);
});

test("an admin without two-step sign-in is asked to turn it on", async ({ page }) => {
  const { userId } = await signInAsNewMember(page);
  await setPlatformAccess(userId, { admin: true, twoFactor: false });
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/admin\/two-factor$/);
  await expect(page.getByRole("link", { name: "Turn on two-step sign-in" })).toHaveAttribute(
    "href",
    "/settings/security",
  );
});

test("an admin suspends an artist, who is signed out and cannot come back", async ({
  page,
  browser,
}) => {
  const artistContext = await browser.newContext();
  const artistPage = await artistContext.newPage();
  const artist = await signInAsNewMember(artistPage, { ownWorkspace: true });
  const artistEmail = await emailOf(artist.userId);

  const { userId } = await signInAsNewMember(page);
  await setPlatformAccess(userId, { admin: true, twoFactor: true });
  await page.goto("/dashboard");
  await page.getByRole("link", { name: "Admin" }).first().click();

  await expect(page.getByRole("heading", { name: "Admin" })).toBeVisible();
  await expect(page.getByText("Sign-ups, last 7 days")).toBeVisible();

  await page.getByRole("link", { name: "System health" }).click();
  for (const line of ["Database", "Background worker", "Disk", "Audio served this month"]) {
    await expect(page.getByRole("heading", { name: line, exact: true })).toBeVisible();
  }

  await page.getByRole("link", { name: "Users" }).click();
  await page.getByLabel("Search by email or name").fill(artistEmail);
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("link", { name: artistEmail }).click();

  await page.getByRole("button", { name: "Suspend account" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Write a reason" })).toBeVisible();
  await page.getByLabel("Reason").fill("Spam reports from labels");
  await page.getByRole("button", { name: "Suspend account" }).click();
  await expect(page.getByText("Suspended", { exact: true })).toBeVisible();

  await artistPage.goto("/dashboard");
  await expect(artistPage).toHaveURL(/\/sign-in/);
  await artistContext.close();

  await page.getByRole("link", { name: "Log", exact: true }).click();
  await expect(page.getByText("Spam reports from labels")).toBeVisible();
});

test("taking the role away closes the area on the next page", async ({ page }) => {
  const { userId } = await signInAsNewMember(page);
  await setPlatformAccess(userId, { admin: true, twoFactor: true });
  await page.goto("/admin/users");
  await expect(page.getByRole("heading", { name: "Users" })).toBeVisible();

  await setPlatformAccess(userId, { admin: false, twoFactor: true });
  await page.goto("/admin");
  await expect(page.getByText(NOT_FOUND)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Users" })).toHaveCount(0);
});

test("the users list fits a phone screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { userId } = await signInAsNewMember(page);
  await setPlatformAccess(userId, { admin: true, twoFactor: true });
  await page.goto("/admin/users");
  await expect(page.getByRole("heading", { name: "Users" })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await page.screenshot({ path: "test-results/admin-users-phone.png", fullPage: true });
});
