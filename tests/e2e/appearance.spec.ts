import { expect, test, type Page } from "@playwright/test";
import { Pool } from "pg";
import { hashPassword } from "@/server/auth/password";
import { accentSwatch, paletteOf } from "@/server/domain/app-theme";
import { E2E_DATABASE_URL } from "./config";
import { seedListenLink } from "./support/listening";
import { hidePreview, showPreview } from "./support/phone-preview";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { signOut } from "./support/person-menu";

test.skip(!canReachDatabase, "the recipient-page check sets a theme in the e2e database");

const background = (theme: Parameters<typeof paletteOf>[0]["theme"]) =>
  paletteOf({ theme, accent: null }).background;

/** The radios hide behind their labels, as on the page: press the label. */
async function choose(page: Page, name: string) {
  await page.locator("label").filter({ hasText: name }).click();
}

test("the browser draws its own parts, such as the calendar, light or dark like the theme", async ({
  page,
}) => {
  const { userId } = await signInAsNewMember(page);
  const scheme = () => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme);
  const glow = () => page.locator("p.neon-text").first();
  for (const theme of ["studio", "daylight", "midnight", "contrast"]) {
    await setTheme(userId, theme);
    await page.goto("/settings/appearance");
    expect(await scheme(), theme).toBe(theme === "daylight" ? "light" : "dark");
    // The neon glow looks like a smudge on a light page.
    if (theme === "daylight") await expect(glow()).toHaveCSS("text-shadow", "none");
    else await expect(glow()).not.toHaveCSS("text-shadow", "none");
  }
});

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
  // The logo takes the colour as well, and not only the name next to it.
  const tile = page.locator("aside svg stop").nth(1);
  await expect(tile).toHaveCSS("stop-color", accentSwatch("contrast", "gold"));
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
    await expect(noScript.getByRole("heading", { level: 1, name: "App theme" })).toBeVisible();
    expect(await shownTheme(noScript)).toEqual({
      theme: "daylight",
      background: background("daylight"),
    });
    await expect(noScript.locator("h1").first()).toHaveCSS("font-family", /GeistPixel/);
  } finally {
    await context.close();
  }
});

test("on a phone the preview of a theme is one tap away from every choice", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInAsNewMember(page);
  await page.goto("/settings/appearance");
  const show = page.getByRole("button", { name: "Show preview" });
  await expect(show).toBeInViewport();
  await choose(page, "High contrast");
  await expect(show).toBeInViewport();
  await page.screenshot({ path: test.info().outputPath("themes-phone.png") });
  await showPreview(page);
  const preview = page.getByRole("group", { name: /^Preview of LinkTrack/ });
  await expect(preview).toBeInViewport({ ratio: 1 });
  await expect(preview).toHaveCSS("background-color", background("contrast"));
  await page.screenshot({ path: test.info().outputPath("theme-preview-phone.png") });
  await hidePreview(page);
  await choose(page, "Gold");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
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

test("signing in brings the account's theme and signing out takes it away, with no reload", async ({
  page,
}) => {
  const { userId } = await signInAsNewMember(page);
  const password = "correct-horse-battery-staple";
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  let email: string;
  try {
    const { rows } = await pool.query<{ email: string }>(
      `update "user" set app_theme = 'midnight' where id = $1 returning email`,
      [userId],
    );
    email = rows[0]?.email ?? "";
    await pool.query(
      `insert into account (account_id, provider_id, user_id, password)
       values ($1, 'credential', $2, $3)`,
      [userId, userId, await hashPassword(password)],
    );
  } finally {
    await pool.end();
  }
  await page.context().clearCookies();
  // An address of its own: auth.spec.ts may have used up the sign-in limit of this one.
  await page.setExtraHTTPHeaders({ "X-Forwarded-For": "203.0.113.52" });

  await page.goto("/sign-in");
  expect(await shownTheme(page)).toEqual({ theme: "studio", background: background("studio") });
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  // Polled, never reloaded: a client-side navigation would keep Studio here for good.
  await expect
    .poll(() => shownTheme(page))
    .toEqual({ theme: "midnight", background: background("midnight") });

  await signOut(page);
  await expect(page).toHaveURL(/\/sign-in$/);
  await expect
    .poll(() => shownTheme(page))
    .toEqual({ theme: "studio", background: background("studio") });
});

test("Midnight is the smooth look: plain font and round corners, in the app only", async ({
  page,
  browser,
}) => {
  const { userId } = await signInAsNewMember(page);
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    // The pixel font stays chosen: the smooth look does not use it anyway.
    await pool.query(
      `update "user" set app_theme = 'midnight', app_accent = null, pixel_font = true
       where id = $1`,
      [userId],
    );
  } finally {
    await pool.end();
  }
  await page.goto("/dashboard");
  expect(await shownTheme(page)).toEqual({ theme: "midnight", background: background("midnight") });
  await expect(page.locator("h1").first()).not.toHaveCSS("font-family", /GeistPixel/);
  await expect(page.locator(".pixel-box").first()).toHaveCSS("border-top-left-radius", "12px");
  // Line icons instead of pixel ones: one icon per link is shown.
  await expectNavIcon(page, "line");

  await page.goto("/settings/appearance");
  await expect(page.getByText("Midnight is the smooth, modern look")).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: "Pixel font for titles and buttons" }),
  ).toBeHidden();
  // Picking a pixel theme brings the switch back, still on.
  await choose(page, "Studio");
  await expect(
    page.getByRole("checkbox", { name: "Pixel font for titles and buttons" }),
  ).toBeChecked();

  // Studio keeps the pixel icons.
  await setTheme(userId, "studio");
  await page.goto("/dashboard");
  await expectNavIcon(page, "pixel");
  await setTheme(userId, "midnight");

  // Recipients see the pixel look, square corners and all.
  const { token } = await seedListenLink();
  const recipient = await browser.newContext();
  try {
    const stranger = await recipient.newPage();
    const [artist, signedOut] = [
      await lookAt(page, `/l/${token}`),
      await lookAt(stranger, `/l/${token}`),
    ];
    expect(artist.theme).toBe("");
    expect(artist.corners).toBe("0px");
    expect(artist).toEqual(signedOut);
  } finally {
    await recipient.close();
  }
});

/** The Home link shows exactly one icon: the line (lucide) one, or the pixel one. */
async function expectNavIcon(page: Page, kind: "line" | "pixel") {
  const shown = page.getByRole("link", { name: "Home" }).first().locator("svg:visible");
  await expect(shown).toHaveCount(1);
  if (kind === "line") await expect(shown).toHaveClass(/\blucide\b/);
  else await expect(shown).not.toHaveClass(/\blucide\b/);
}

async function setTheme(userId: string, theme: string) {
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    await pool.query(`update "user" set app_theme = $2 where id = $1`, [userId, theme]);
  } finally {
    await pool.end();
  }
}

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
        radius: root.getPropertyValue("--radius").trim(),
        corners: getComputedStyle(document.querySelector(".pixel-box") ?? document.body)
          .borderTopLeftRadius,
      };
    })),
    headingFont: await heading.evaluate((element) => getComputedStyle(element).fontFamily),
  };
}
