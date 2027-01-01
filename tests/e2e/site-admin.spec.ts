import { rm, writeFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { E2E_BACKUP_STATUS_FILE } from "./config";
import { emailOf, setPlatformAccess } from "./support/admin";
import { canReachDatabase, signInAsNewMember } from "./support/member";

test.skip(!canReachDatabase, "needs the e2e database");

// The app's shell streams before the access check, so a refusal is the
// not-found page with a 200 status. The code is public: hiding that /admin
// exists is not the goal; showing nothing of it is.
const NOT_FOUND = "Page not found";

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
  // This instance has no mailer, so there is nothing to turn on or test.
  await expect(page.getByText("This server has no mailbox to send from")).toBeVisible();
  await expect(page.getByRole("button", { name: "Send me a test alert" })).toHaveCount(0);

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
  await expect(page.getByText("Spam reports from labels", { exact: true })).toBeVisible();
});

test("the health page says whether backups leave the server", async ({ page }) => {
  test.skip(!!process.env.E2E_EXTERNAL_BASE_URL, "needs the status file of the instance it starts");
  const { userId } = await signInAsNewMember(page);
  await setPlatformAccess(userId, { admin: true, twoFactor: true });
  const line = page
    .getByRole("listitem")
    .filter({ has: page.getByRole("heading", { name: "Last backup" }) });
  try {
    await writeFile(E2E_BACKUP_STATUS_FILE, "2026-12-25T03:31:00Z\noff-site: none\n");
    await page.goto("/admin/health");
    await expect(line).toContainText("Check soon");
    await expect(line).toContainText("LinkTrack keeps your backups only on this server");

    await writeFile(E2E_BACKUP_STATUS_FILE, "2026-12-25T03:31:00Z\noff-site: google-cloud\n");
    await page.reload();
    await expect(line).toContainText("OK");
    await expect(line).toContainText("An encrypted copy of it is in Google Cloud.");
  } finally {
    await rm(E2E_BACKUP_STATUS_FILE, { force: true });
  }
});

test("an admin gives an artist a plan and takes it back, with no effect while plans are off", async ({
  page,
  browser,
}) => {
  const artistPage = await (await browser.newContext()).newPage();
  const artist = await signInAsNewMember(artistPage, { ownWorkspace: true });
  const artistEmail = await emailOf(artist.userId);
  const listRow = page.getByRole("listitem").filter({ hasText: artistEmail });

  const { userId } = await signInAsNewMember(page);
  await setPlatformAccess(userId, { admin: true, twoFactor: true });
  await page.goto(`/admin/users?q=${artistEmail}`);
  await expect(listRow.getByText("No plan limits", { exact: true })).toBeVisible();
  await expect(listRow).toContainText("0 MB of 1 GB");
  await expect(page.getByText("Plans are off on this server")).toBeVisible();

  await page.getByRole("link", { name: artistEmail }).click();
  await expect(page.getByText("This has no effect yet.")).toBeVisible();
  await page.getByLabel("Last day").fill("2020-01-01");
  await page.getByRole("button", { name: "Give plan" }).click();
  await expect(page.getByText("This date has passed.")).toBeVisible();
  await expect(page.getByText("Write why (at least 3 characters).")).toBeVisible();

  await page.getByLabel("Last day").fill("2999-01-31");
  await page.getByLabel("Why").fill("Beta tester since day one");
  await page.getByRole("button", { name: "Give plan" }).click();
  await expect(page.getByText("Given now: Pro, until Jan 31, 2999.")).toBeVisible();
  await page.goto(`/admin/users?q=${artistEmail}`);
  await expect(listRow.getByText("Pro · given, no effect yet")).toBeVisible();

  // The artist sees no plan anywhere, and the same storage limit as before.
  await artistPage.goto("/tracks/new");
  await artistPage.getByLabel("Title", { exact: true }).fill("Night Drive");
  await artistPage.getByRole("button", { name: "Create track" }).click();
  await expect(artistPage.getByText("0 MB of your 1 GB used.")).toBeVisible();
  await expect(artistPage.getByText(/upgrade|\bPro\b|your plan/i)).toHaveCount(0);
  await expect(artistPage.getByRole("link", { name: "Plan", exact: true })).toHaveCount(0);
  await artistPage.goto("/settings/look");
  await expect(artistPage.getByRole("button", { name: "Save my look" })).toBeVisible();
  await expect(artistPage.getByText(/upgrade|\bPro\b|your plan/i)).toHaveCount(0);
  await artistPage.goto("/settings/plan");
  await expect(artistPage.getByRole("heading", { name: "Your plan" })).toHaveCount(0);
  await artistPage.context().close();

  await page.getByRole("link", { name: artistEmail }).click();
  await page.getByRole("button", { name: "Remove given plan" }).click();
  await expect(page.getByText("Given now:")).toHaveCount(0);
  const signOutEverywhere = page.getByRole("button", { name: "Sign out everywhere" });
  await signOutEverywhere.click();
  await expect(signOutEverywhere).toHaveCount(0);
  await page.getByRole("link", { name: "See this account's history in the log" }).click();
  await expect(page.getByText(`Plan given · Pro · ${artistEmail}`)).toBeVisible();
  await expect(page.getByText("Beta tester since day one")).toBeVisible();
  await expect(page.getByText(`Given plan removed · Pro · ${artistEmail}`)).toBeVisible();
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

test("the users list and an account fit a phone screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { userId } = await signInAsNewMember(page);
  await setPlatformAccess(userId, { admin: true, twoFactor: true });
  for (const path of ["/admin/users", `/admin/users/${userId}`]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 2 })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  }
});
