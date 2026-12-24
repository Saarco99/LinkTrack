import { expect, test, type Page } from "@playwright/test";
import { emailOf, setPlatformAccess } from "./support/admin";
import { canReachDatabase, signInAsNewMember } from "./support/member";

test.skip(!canReachDatabase, "needs the e2e database");

const adminLinks = (page: Page) => page.locator('a[href^="/admin"]');

async function openAdminAsAdmin(page: Page): Promise<string> {
  const { userId } = await signInAsNewMember(page, { ownWorkspace: true });
  await setPlatformAccess(userId, { admin: true, twoFactor: true });
  await page.goto("/admin");
  await expect(page.getByText("Sign-ups, last 7 days")).toBeVisible();
  return userId;
}

test("no admin page sends a regular account anything about others", async ({ page, browser }) => {
  const other = await browser.newContext();
  try {
    const artist = await signInAsNewMember(await other.newPage(), { ownWorkspace: true });
    const email = await emailOf(artist.userId);
    await signInAsNewMember(page, { ownWorkspace: true });
    const areas = ["", "/health", "/users", "/tickets", "/plans", "/legal", "/audit"];
    for (const path of [...areas, "/two-factor", `/users/${artist.userId}`]) {
      const answers: string[] = [];
      page.on("response", async (response) => {
        if (response.url().includes("/admin")) answers.push(await response.text().catch(() => ""));
      });
      await page.goto(`/admin${path}`);
      await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
      await page.waitForLoadState("networkidle");
      page.removeAllListeners("response");
      expect(answers.length, path).toBeGreaterThan(0);
      expect(answers.join("\n"), path).not.toContain(email);
      await expect(adminLinks(page)).toHaveCount(0);
    }
  } finally {
    await other.close();
  }
});

test("an open tab follows the account that signs in from another tab", async ({
  page,
  context,
}) => {
  await openAdminAsAdmin(page);
  const secondTab = await context.newPage();
  await signInAsNewMember(secondTab, { ownWorkspace: true });
  await expect(adminLinks(secondTab)).toHaveCount(0);

  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await expect(adminLinks(page)).toHaveCount(0);
  await expect(page.getByText("Sign-ups, last 7 days")).toHaveCount(0);
});

test("the Admin link goes away with the admin rights", async ({ page }) => {
  const userId = await openAdminAsAdmin(page);
  await setPlatformAccess(userId, { admin: false, twoFactor: true });
  await page.getByRole("link", { name: "System health" }).click();
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await expect(adminLinks(page)).toHaveCount(0);
});
