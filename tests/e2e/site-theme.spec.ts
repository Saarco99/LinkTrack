import { expect, test, type Page } from "@playwright/test";
import { canReachDatabase, signInAsNewMember } from "./support/member";

const theme = (page: Page) =>
  page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue("--app-theme").trim(),
  );
const toLight = (page: Page) => page.getByRole("button", { name: "Switch to the light page" });
const toDark = (page: Page) => page.getByRole("button", { name: "Switch to the dark page" });

test("a visitor switches the public pages to light and back", async ({ page }) => {
  await page.goto("/");
  expect(await theme(page)).toBe("studio");
  await expect(toDark(page)).toHaveCount(0);

  await toLight(page).focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => theme(page)).toBe("daylight");
  await expect(page.getByText("The page is light now.")).toBeAttached();
  await expect(toDark(page)).toBeFocused();
  await page.screenshot({ path: test.info().outputPath("light.png"), fullPage: true });

  // The next page, a reload and the sign-in page follow, before any script.
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Plans" }).click();
  await expect(page).toHaveURL(/\/plans$/);
  expect(await theme(page)).toBe("daylight");
  await page.route("**/*.js*", (route) => route.abort());
  for (const path of ["/", "/sign-in"]) {
    await page.goto(path);
    expect(await theme(page), path).toBe("daylight");
  }
  await page.unroute("**/*.js*");

  await page.goto("/");
  await toDark(page).click();
  await expect.poll(() => theme(page)).toBe("studio");
  await toLight(page).click();
  await expect.poll(() => theme(page)).toBe("daylight");
  await toDark(page).click();
  await expect.poll(() => theme(page)).toBe("studio");
  await page.reload();
  expect(await theme(page)).toBe("studio");
});

test("a page the visitor comes back to knows what they chose elsewhere", async ({ page }) => {
  await page.goto("/");
  await toLight(page).click();
  await expect.poll(() => theme(page)).toBe("daylight");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Plans" }).click();
  await expect(page).toHaveURL(/\/plans$/);
  await toDark(page).click();
  await expect.poll(() => theme(page)).toBe("studio");
  // Back without a reload: the first page kept its state meanwhile.
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText("The page is light now.")).toHaveCount(0);
  await toLight(page).click();
  await expect.poll(() => theme(page)).toBe("daylight");
});

test("the choice is there after another site and Back, and the server keeps it for a year", async ({
  page,
}) => {
  await page.goto("/");
  const answer = page.waitForResponse((one) => one.url().includes("/theme.css?chosen="));
  await toLight(page).click();
  await expect.poll(() => theme(page)).toBe("daylight");
  // Safari keeps a cookie of a script for 7 days, and one of the server for as long as it says.
  expect(await (await answer).headerValue("set-cookie")).toMatch(
    /^linktrack_site_theme=light; Path=\/; Max-Age=31536000/,
  );
  await page.goto("about:blank");
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  expect(await theme(page)).toBe("daylight");
});

test("the button fits on the smallest phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/");
  await toLight(page).click();
  await expect(toDark(page)).toBeInViewport({ ratio: 1 });
  // The colours fade over, and a picture in between looks wrong.
  // Only the fades: another animation may never end.
  const fading = () =>
    page.evaluate(
      () =>
        document
          .getAnimations()
          .filter((one) => one instanceof CSSTransition && one.playState === "running").length,
    );
  await expect.poll(fading).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.screenshot({ path: test.info().outputPath("light-phone.png") });
});

test("without scripts there is no button that does nothing", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    await page.goto("/");
    await expect(page.getByRole("link", { name: "Sign in" }).first()).toBeVisible();
    await expect(toLight(page)).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("an account's own theme wins over what the browser remembers", async ({ page }) => {
  test.skip(!canReachDatabase, "signs a member in through the e2e database");
  await page.goto("/");
  await toLight(page).click();
  await expect.poll(() => theme(page)).toBe("daylight");
  await signInAsNewMember(page);
  expect(await theme(page)).toBe("studio");
  await page.goto("/features");
  expect(await theme(page)).toBe("studio");
  await expect(toLight(page)).toHaveCount(0);
});
