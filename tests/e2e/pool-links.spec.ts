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

const SEND = "I want to send my music";
const HEAR = "I want to hear new music";
const door = (page: Page, name: string) => page.getByRole("main").getByRole("link", { name });

test("two doors lead from the home page and the sign-up to the right form", async ({ page }) => {
  await page.setViewportSize(SMALL_PHONE);
  for (const path of ["/", "/sign-up"]) {
    await page.goto(path);
    await expect(door(page, HEAR)).toBeVisible();
    await expect(page.getByText("Here to listen?")).toHaveCount(0);
    await fits(page);
    await page.screenshot({
      path: test.info().outputPath(`doors${path.replace("/", "-")}.png`),
      fullPage: true,
    });
    await door(page, HEAR).click();
    await expect(page).toHaveURL(/\/sign-up\/listener$/);
    await expect(page.getByRole("heading", { name: "Create a listener account" })).toBeVisible();

    await page.goto(path);
    await door(page, SEND).click();
    await expect(page).toHaveURL(/\/sign-up\/artist$/);
    await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  }
  await expect(
    page.getByRole("main").getByRole("link", { name: "Create a free account" }),
  ).toHaveCount(0);
});

test("the form says which door it was, and leads back to the question", async ({ page }) => {
  for (const [path, name] of [
    ["/sign-up/artist", SEND],
    ["/sign-up/listener", HEAR],
  ] as const) {
    await page.goto(path);
    const main = page.getByRole("main");
    await expect(main.getByText(name)).toBeVisible();
    await page.screenshot({ path: test.info().outputPath(`form-${path.slice(9)}.png`) });
    await main.getByRole("link", { name: "Change what brings you here" }).click();
    await expect(page).toHaveURL(/\/sign-up$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "What brings you here?" }),
    ).toBeVisible();
    await page.goBack();
    await expect(page.getByRole("button", { name: "Create account" })).toBeVisible();
  }
});

test("the doors work with the keyboard, without JavaScript and right-to-left", async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await door(page, SEND).focus();
  await page.keyboard.press("Tab");
  await expect(door(page, HEAR)).toBeFocused();
  await page.screenshot({ path: test.info().outputPath("doors-computer.png") });
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/sign-up\/listener$/);

  const plain = await browser.newPage({ javaScriptEnabled: false, viewport: SMALL_PHONE });
  await plain.goto(new URL("/sign-up", page.url()).toString());
  await door(plain, HEAR).click();
  await expect(plain).toHaveURL(/\/sign-up\/listener$/);
  await plain.close();

  await page.setViewportSize(SMALL_PHONE);
  await page.goto("/sign-up");
  await page.evaluate(() => document.documentElement.setAttribute("dir", "rtl"));
  await fits(page);
  await page.screenshot({ path: test.info().outputPath("doors-rtl.png"), fullPage: true });
});

test("somebody who signs in finds the pool too, and a shared track asks nothing", async ({
  page,
}) => {
  await page.goto("/sign-in");
  await page.getByRole("link", { name: "Join the track pool" }).click();
  await expect(page).toHaveURL(/\/sign-up\/listener$/);
  await page.goto("/sign-up/listener?shared=1");
  await expect(page.getByText("Somebody shared a new track with you.")).toBeVisible();
  await expect(page.getByText(HEAR)).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Create an artist account" })).toHaveAttribute(
    "href",
    "/sign-up/artist",
  );
});

test("an artist opens the pool from next to Help, also on a phone", async ({ page }) => {
  const { userId } = await signInAsNewMember(page, { ownWorkspace: true, secondInstance: true });
  const menu = page.getByRole("navigation", { name: "Main" });
  const entry = menu.getByRole("link", { name: "Feed" });
  const onPhone = page.getByRole("banner").getByRole("link", { name: "Feed" });

  // Like the pool itself: not for an address that nobody has confirmed.
  await queryMail(`update "user" set email_verified = false where id = $1`, [userId]);
  await page.goto("/dashboard");
  await expect(menu.getByRole("link", { name: "Contacts" })).toBeVisible();
  await expect(entry).toHaveCount(0);

  await queryMail(`update "user" set email_verified = true where id = $1`, [userId]);
  await page.goto("/dashboard");
  await expect(entry).toBeVisible();
  await expect(onPhone).toBeHidden();
  await page.screenshot({ path: test.info().outputPath("menu.png") });
  await entry.click();
  await expect(page).toHaveURL(/\/pool$/);

  await page.setViewportSize(SMALL_PHONE);
  await page.goto("/dashboard");
  await expect(menu.getByRole("link")).toHaveCount(6);
  await expect(onPhone).toBeVisible();
  await fits(page);
  await page.screenshot({ path: test.info().outputPath("home-phone.png") });
  await onPhone.click();
  await expect(page).toHaveURL(/\/pool$/);
});
