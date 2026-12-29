import { expect, test, type Page } from "@playwright/test";
import { queryMail } from "./support/mail-database";
import { signInAsNewMember } from "./support/member";

// Runs against the second instance (playwright.config.ts), where the pool is
// open to everybody. landing.spec.ts checks that nothing leads there while it is off.

const SMALL_PHONE = { width: 320, height: 700 };

async function fits(page: Page) {
  const wider = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(wider).toBeLessThanOrEqual(0);
}

test("a visitor finds the listener sign-up from the home page and both forms", async ({ page }) => {
  await page.setViewportSize(SMALL_PHONE);
  for (const path of ["/", "/sign-in", "/sign-up"]) {
    await page.goto(path);
    const main = page.getByRole("main");
    await expect(main.getByText("Here to listen?")).toBeVisible();
    await fits(page);
    await page.screenshot({
      path: test.info().outputPath(`pool-link${path.replace("/", "-")}.png`),
      fullPage: true,
    });
    await main.getByRole("link", { name: "Join the track pool" }).click();
    await expect(page).toHaveURL(/\/sign-up\/listener$/);
    await expect(page.getByRole("heading", { name: "Create a listener account" })).toBeVisible();
  }
});

test("an artist opens the pool from the menu, and from Home on a phone", async ({ page }) => {
  const { userId } = await signInAsNewMember(page, { ownWorkspace: true, secondInstance: true });
  const menu = page.getByRole("navigation", { name: "Main" });
  const entry = menu.getByRole("link", { name: "Track pool" });
  const onHome = page.getByRole("main").getByRole("link", { name: /^Track pool/ });

  // Like the pool itself: not for an address that nobody has confirmed.
  await queryMail(`update "user" set email_verified = false where id = $1`, [userId]);
  await page.goto("/dashboard");
  await expect(menu.getByRole("link", { name: "Contacts" })).toBeVisible();
  await expect(entry).toHaveCount(0);

  await queryMail(`update "user" set email_verified = true where id = $1`, [userId]);
  await page.goto("/dashboard");
  // The menu comes before the page, so wait until the entry on Home exists.
  await expect(page.getByRole("main").locator('a[href="/pool"]')).toHaveCount(1);
  await expect(onHome).toBeHidden();
  await page.screenshot({ path: test.info().outputPath("menu.png") });
  await entry.click();
  await expect(page).toHaveURL(/\/pool$/);

  await page.setViewportSize(SMALL_PHONE);
  await page.goto("/dashboard");
  await expect(menu.getByRole("link")).toHaveCount(6);
  await expect(onHome).toBeVisible();
  await fits(page);
  await page.screenshot({ path: test.info().outputPath("home-phone.png"), fullPage: true });
  await onHome.click();
  await expect(page).toHaveURL(/\/pool$/);
});
