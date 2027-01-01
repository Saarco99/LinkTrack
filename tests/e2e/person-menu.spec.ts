import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { paletteOf, type AppTheme } from "@/server/domain/app-theme";
import { query, seedCampaign } from "./support/campaign-message";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { menuButton, openMenu, signOut } from "./support/person-menu";

test.skip(
  !canReachDatabase,
  "set E2E_DATABASE_URL and E2E_AUTH_SECRET to the external instance's database and secret",
);

// One menu behind the picture (#404), in the artist app. The pool's is in
// pool-navigation.spec.ts. Here artist pages are open, and the pool is off.
const PHONE = { width: 390, height: 844 };
const SMALL_PHONE = { width: 320, height: 568 };
const ON_ITS_SIDE = { width: 667, height: 375 };
const COMPUTER = { width: 1280, height: 900 };
/** Set to a folder to keep pictures of the screens. */
const SHOTS = process.env.POOL_SCREENSHOTS;

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  // What fades in is there.
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

async function artist(page: Page) {
  const member = await signInAsNewMember(page, { ownWorkspace: true });
  await query("insert into artist_profile (workspace_id, display_name) values ($1, $2)", [
    member.workspaceId,
    "Nova Lights",
  ]);
  return member;
}

const background = (theme: AppTheme) => paletteOf({ theme, accent: null }).background;
const shownBackground = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const savedLook = (userId: string) =>
  query('select app_theme, app_accent, pixel_font from "user" where id = $1', [userId]);

const ITEMS = ["Account", "My page", "Light", "Dark", "All themes", "Help", "Sign out"];
const items = (page: Page) => page.getByRole("menu").locator("[role^=menuitem]");

test.describe("on a phone", () => {
  test.use({ viewport: PHONE, hasTouch: true, isMobile: true });

  test("the top bar has the logo and the picture, and the menu leads everywhere", async ({
    page,
  }) => {
    await artist(page);
    await page.goto("/tracks");
    const bar = page.getByRole("banner");
    await expect(bar.getByRole("link")).toHaveCount(1);
    await expect(bar.getByRole("button")).toHaveAccessibleName("Menu for Nova Lights");
    await shot(page, "1-closed-phone-dark");
    for (const [name, address] of [
      ["Account", /\/settings\/profile$/],
      ["My page", /\/settings\/artist-page$/],
      ["All themes", /\/settings\/appearance$/],
      ["Help", /\/help\?from=%2Ftracks$/],
    ] as const) {
      await page.goto("/tracks");
      const menu = await openMenu(page);
      await expect(items(page)).toHaveText(ITEMS);
      await menu.getByRole("menuitem", { name }).tap();
      await expect(page).toHaveURL(address);
      await expect(menu).toHaveCount(0);
    }
    await signOut(page);
    await expect(page).toHaveURL(/\/sign-in$/);
  });

  test("the menu fits every small screen, in both reading directions, and the page stays where it was", async ({
    page,
  }) => {
    await artist(page);
    for (const size of [PHONE, SMALL_PHONE, ON_ITS_SIDE]) {
      await page.setViewportSize(size);
      for (const dir of ["ltr", "rtl"]) {
        const at = `${size.width} ${dir}`;
        await page.goto("/settings/appearance");
        // It comes with the row of settings above the page, which moves everything down.
        await expect(menuButton(page)).toBeVisible();
        await page.evaluate((value) => (document.documentElement.dir = value), dir);
        await page.evaluate(() => window.scrollTo(0, 200));
        const top = await page.evaluate(() => window.scrollY);
        const menu = await openMenu(page);
        if (dir === "ltr" || size === SMALL_PHONE) {
          await shot(page, `2-open-${size.width}-${dir}`);
        }
        const box = (await menu.boundingBox())!;
        const picture = (await menuButton(page).boundingBox())!;
        expect(box.x, at).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, at).toBeLessThanOrEqual(size.width);
        expect(box.y, at).toBeGreaterThanOrEqual(picture.y + picture.height);
        expect(box.y + box.height, at).toBeLessThanOrEqual(size.height);
        // The picture is the last thing in the bar, and the menu hangs under it.
        if (dir === "ltr") expect(picture.x + picture.width, at).toBeGreaterThan(size.width - 24);
        else expect(picture.x, at).toBeLessThan(24);
        for (const item of await items(page).all()) {
          await item.scrollIntoViewIfNeeded();
          const row = (await item.boundingBox())!;
          expect(row.height, at).toBeGreaterThanOrEqual(44);
          // Nothing lies over it, such as the tab bar.
          expect(
            await item.evaluate((element) => {
              const { left, top, width, height } = element.getBoundingClientRect();
              const over = document.elementFromPoint(left + width / 2, top + height / 2);
              return element.contains(over) && element.scrollWidth <= element.clientWidth;
            }),
            at,
          ).toBe(true);
        }
        expect(await page.evaluate(() => window.scrollY), at).toBe(top);
        await page.keyboard.press("Escape");
        await expect(menu).toHaveCount(0);
        expect(await page.evaluate(() => window.scrollY), at).toBe(top);
      }
    }
  });

  test("light and dark change at once and are kept, and the accent stays", async ({ page }) => {
    const { userId } = await artist(page);
    await query(`update "user" set app_accent = 'teal', pixel_font = false where id = $1`, [
      userId,
    ]);
    await page.goto("/dashboard");
    const menu = await openMenu(page);
    await shot(page, "3-open-phone-dark");
    await expect(menu.getByRole("menuitemradio", { name: "Dark" })).toBeChecked();
    await menu.getByRole("menuitemradio", { name: "Light" }).tap();
    await expect.poll(() => shownBackground(page)).toBe(background("daylight"));
    // The menu stays, so that somebody can look and press the other one.
    await expect(menu.getByRole("menuitemradio", { name: "Light" })).toBeChecked();
    await expect(menu.getByRole("menuitemradio", { name: "Dark" })).not.toBeChecked();
    await shot(page, "3-open-phone-light");
    expect(await savedLook(userId)).toEqual([
      { app_theme: "daylight", app_accent: "teal", pixel_font: false },
    ]);
    await page.keyboard.press("Escape");
    await shot(page, "1-closed-phone-light");
    await page.reload();
    expect(await shownBackground(page)).toBe(background("daylight"));
    await openMenu(page);
    await menu.getByRole("menuitemradio", { name: "Dark" }).tap();
    await expect.poll(() => shownBackground(page)).toBe(background("studio"));
  });

  test("another theme has its own name in the menu, and the way back to it", async ({ page }) => {
    const { userId } = await artist(page);
    await query(`update "user" set app_theme = 'midnight' where id = $1`, [userId]);
    await page.goto("/dashboard");
    const menu = await openMenu(page);
    const midnight = menu.getByRole("menuitemradio", { name: "Midnight" });
    await expect(midnight).toBeChecked();
    await expect(menu.getByRole("menuitemradio", { name: "Dark" })).not.toBeChecked();
    await shot(page, "4-open-phone-midnight");
    await menu.getByRole("menuitemradio", { name: "Light" }).tap();
    await expect.poll(() => shownBackground(page)).toBe(background("daylight"));
    await midnight.tap();
    await expect.poll(() => shownBackground(page)).toBe(background("midnight"));
    expect(await savedLook(userId)).toMatchObject([{ app_theme: "midnight" }]);
  });

  test("a theme that did not reach the server is not shown as chosen", async ({
    page,
    context,
  }) => {
    await artist(page);
    await page.goto("/dashboard");
    const menu = await openMenu(page);
    await context.setOffline(true);
    await menu.getByRole("menuitemradio", { name: "Light" }).tap();
    await expect(
      page.getByRole("alert").filter({ hasText: "LinkTrack did not answer" }),
    ).toBeVisible();
    await expect(menu.getByRole("menuitemradio", { name: "Dark" })).toBeChecked();
    await context.setOffline(false);
  });
});

test.describe("on a computer", () => {
  test.use({ viewport: COMPUTER });

  test("the name at the end of the sidebar opens the menu upwards, with the keyboard too", async ({
    page,
  }) => {
    await artist(page);
    await page.goto("/contacts");
    const side = page.getByRole("complementary");
    const button = menuButton(page);
    await expect(button).toContainText("Nova Lights");
    // Help has room here, and signing out is only in the menu.
    await expect(side.getByRole("link", { name: "Help" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign out" })).toHaveCount(0);
    await shot(page, "5-closed-computer");

    await button.focus();
    await page.keyboard.press("Enter");
    const menu = page.getByRole("menu");
    await expect(items(page)).toHaveText(ITEMS);
    await expect(items(page).first()).toBeFocused();
    await shot(page, "5-open-computer");
    const box = (await menu.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual((await button.boundingBox())!.y);
    await page.keyboard.press("ArrowDown");
    await expect(items(page).nth(1)).toBeFocused();
    await page.keyboard.press("End");
    await expect(menu.getByRole("menuitem", { name: "Sign out" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(button).toBeFocused();

    // The theme with the keyboard, without leaving the page.
    await page.keyboard.press("Enter");
    await page.keyboard.press("l");
    await expect(menu.getByRole("menuitemradio", { name: "Light" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.poll(() => shownBackground(page)).toBe(background("daylight"));
    await expect(menu.getByRole("menuitemradio", { name: "Light" })).toBeFocused();
    await shot(page, "5-open-computer-light");
    await page.keyboard.press("Escape");
    await expect(button).toBeFocused();
  });

  test("the questions about unsaved text come over the closed menu and get the focus", async ({
    page,
  }) => {
    const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
    const campaignId = await seedCampaign(workspaceId, [{ name: "Maya Stone" }]);
    await page.goto(`/campaigns/${campaignId}/message`);
    await page.getByRole("textbox", { name: "Subject" }).fill("Not sent yet");
    const leave = page.getByRole("alertdialog", { name: "Leave without saving?" });
    const stay = leave.getByRole("button", { name: "Stay here" });
    const focusIsIn = () =>
      leave.evaluate((dialog) => dialog.contains(document.activeElement)).catch(() => false);

    for (const name of ["Sign out", "Account"]) {
      await menuButton(page).focus();
      await page.keyboard.press("Enter");
      await page.getByRole("menuitem", { name }).press("Enter");
      await expect(leave, name).toBeVisible();
      // By its attribute: a role is not found behind a question, and the menu could still be there.
      await expect(page.locator("[role=menu]"), name).toHaveCount(0);
      await expect.poll(focusIsIn, name).toBe(true);
      await stay.press("Enter");
      await expect(leave, name).toHaveCount(0);
      // Not lost at the top of the page.
      await expect(menuButton(page), name).toBeFocused();
    }
    await expect(page.getByRole("textbox", { name: "Subject" })).toHaveText("Not sent yet");
  });
});
