import { expect, test, type Page } from "@playwright/test";
import { Pool } from "pg";
import { paletteOf } from "@/server/domain/app-theme";
import { E2E_DATABASE_URL } from "./config";
import { seedListenLink } from "./support/listening";
import { canReachDatabase, signInAsNewMember } from "./support/member";

test.skip(!canReachDatabase, "the recipient-page check sets a theme in the e2e database");

const background = (theme: Parameters<typeof paletteOf>[0]["theme"]) =>
  paletteOf({ theme, accent: null }).background;

/** The radios hide behind their labels, as on the page: press the label. */
async function choose(page: Page, name: string) {
  await page.locator("label").filter({ hasText: name }).click();
}

/** The theme's name (`--app-theme`, empty without one) and the page's colour as the browser has it. */
function shownTheme(page: Page) {
  return page.evaluate(() => ({
    theme: getComputedStyle(document.documentElement).getPropertyValue("--app-theme").trim(),
    background: getComputedStyle(document.body).backgroundColor,
  }));
}

test("a theme is kept for the account, shown before any script, and saved without one", async ({
  page,
  browser,
}) => {
  await signInAsNewMember(page);
  await page.goto("/settings/appearance");
  expect(await shownTheme(page)).toEqual({ theme: "studio", background: background("studio") });

  await choose(page, "High contrast");
  await choose(page, "Gold");
  await page.getByRole("checkbox", { name: "Pixel font for titles and buttons" }).uncheck();
  // The preview follows the choice before anything is saved.
  await expect(page.getByRole("group", { name: /^Preview of LinkTrack/ })).toHaveCSS(
    "background-color",
    background("contrast"),
  );
  expect((await shownTheme(page)).theme).toBe("studio");

  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
  await expect
    .poll(() => shownTheme(page))
    .toEqual({
      theme: "contrast",
      background: background("contrast"),
    });
  // It stays on the next page too.
  await page.getByRole("link", { name: "Home" }).first().click();
  await expect(page).toHaveURL(/\/dashboard$/);
  expect(await shownTheme(page)).toEqual({ theme: "contrast", background: background("contrast") });
  await expect(page.locator("h1").first()).not.toHaveCSS("font-family", /GeistPixel/);

  // A fresh page load with scripts off starts in the theme, and the form saves without them.
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    await context.addCookies(await page.context().cookies());
    const noScript = await context.newPage();
    await noScript.goto("/settings/appearance");
    expect(await shownTheme(noScript)).toEqual({
      theme: "contrast",
      background: background("contrast"),
    });
    await choose(noScript, "Daylight");
    await noScript.getByRole("checkbox", { name: "Pixel font for titles and buttons" }).check();
    await noScript.getByRole("button", { name: "Save" }).click();
    await expect(noScript.getByRole("heading", { level: 1, name: "Appearance" })).toBeVisible();
    expect(await shownTheme(noScript)).toEqual({
      theme: "daylight",
      background: background("daylight"),
    });
    await expect(noScript.locator("h1").first()).toHaveCSS("font-family", /GeistPixel/);
  } finally {
    await context.close();
  }
});

test("pages recipients see keep their own look, whatever the artist's theme", async ({
  page,
  browser,
}) => {
  const { userId } = await signInAsNewMember(page);
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    await pool.query(
      `update "user" set app_theme = 'daylight', app_accent = 'teal', pixel_font = false
       where id = $1`,
      [userId],
    );
  } finally {
    await pool.end();
  }
  await page.goto("/dashboard");
  expect(await shownTheme(page)).toEqual({ theme: "daylight", background: background("daylight") });

  const { token } = await seedListenLink();
  // Closed links show the same page as any other, so they count too.
  const paths = [`/l/${token}`, "/c/AAAAAAAAAAAAAAAAAAAAAA", "/r/AAAAAAAAAAAAAAAAAAAAAA"];
  const recipient = await browser.newContext();
  try {
    const signedOut = await recipient.newPage();
    for (const path of paths) {
      const [artist, stranger] = [await lookAt(page, path), await lookAt(signedOut, path)];
      expect(artist.theme, path).toBe("");
      expect(artist, path).toEqual(stranger);
    }
  } finally {
    await recipient.close();
  }
});

/** What a recipient page shows: theme, colours and the heading font. */
async function lookAt(page: Page, path: string) {
  await page.goto(path);
  const heading = page.locator("h1").first();
  await expect(heading).toBeVisible();
  return {
    ...(await shownTheme(page)),
    ...(await page.evaluate(() => {
      const root = getComputedStyle(document.documentElement);
      return {
        primary: root.getPropertyValue("--primary").trim(),
        edge: root.getPropertyValue("--pixel-edge").trim(),
        display: root.getPropertyValue("--display-font").trim(),
      };
    })),
    headingFont: await heading.evaluate((element) => getComputedStyle(element).fontFamily),
  };
}
