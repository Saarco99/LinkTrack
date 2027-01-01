import { expect, test, type Page } from "@playwright/test";
import { confirmEmail, setPlatformAccess } from "./support/admin";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { openMenu } from "./support/person-menu";

test.skip(!canReachDatabase, "needs the e2e database");

const SECOND = { secondInstance: true } as const;
const PHONES = [
  { width: 390, height: 844 },
  { width: 320, height: 568 },
];

async function openTesters(page: Page) {
  const { userId } = await signInAsNewMember(page, { ownWorkspace: true, ...SECOND });
  await setPlatformAccess(userId, { admin: true, twoFactor: true, ...SECOND });
  await page.goto("/admin");
  await page
    .getByRole("navigation", { name: "Admin sections" })
    .getByRole("link", { name: "Testers" })
    .click();
  await expect(page.getByRole("heading", { name: "Testers", exact: true })).toBeVisible();
}

test("an admin lets an artist try the artist page, and takes it back, on a phone", async ({
  page,
  browser,
  baseURL,
}, info) => {
  await page.setViewportSize(PHONES[0]!);
  await openTesters(page);
  const context = await browser.newContext({ baseURL, viewport: PHONES[0]! });
  const artist = await context.newPage();
  const { userId, email } = await signInAsNewMember(artist, {
    ownWorkspace: true,
    emailVerified: false,
    ...SECOND,
  });
  const hasMyPage = async (isThere: boolean) => {
    await artist.goto("/dashboard");
    const menu = await openMenu(artist);
    await expect(menu.getByRole("menuitem", { name: "Help" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "My page" })).toHaveCount(isThere ? 1 : 0);
  };
  await hasMyPage(false);

  // Nothing is ticked for the pool: it is open to everybody here.
  const tick = page.getByRole("checkbox", { name: "Artist page" });
  await expect(tick).toBeChecked();
  await expect(page.getByRole("checkbox")).toHaveCount(1);
  await tick.uncheck();
  await page.getByLabel("Email address").fill(email.toUpperCase());
  await page.getByRole("button", { name: "Add tester" }).click();
  await expect(page.getByText("Tick at least one.")).toBeVisible();
  await expect(page.getByLabel("Email address")).toHaveValue(email.toUpperCase());
  await expect(tick).not.toBeChecked();
  await tick.check();
  await page.getByRole("button", { name: "Add tester" }).click();

  const person = page.getByRole("listitem").filter({ hasText: email }).first();
  await expect(person).toContainText("Has to press the link in the confirmation email");
  await expect(page.getByLabel("Email address")).toHaveValue("");
  const tries = person.getByRole("button", { name: "Artist page", exact: true });
  await expect(tries).toHaveAttribute("aria-pressed", "true");
  for (const size of [{ width: 1280, height: 860 }, ...PHONES]) {
    await page.setViewportSize(size);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    ).toBeLessThanOrEqual(0);
    await page.screenshot({
      path: info.outputPath(`testers-${size.width}.png`),
      fullPage: true,
    });
  }

  // An address that nobody confirmed could be anybody's.
  await hasMyPage(false);
  await confirmEmail(userId, SECOND);
  await hasMyPage(true);
  await artist.getByRole("menuitem", { name: "My page" }).click();
  await artist.getByRole("button", { name: "Make my page" }).click();
  await artist.getByRole("button", { name: "Turn on my page" }).click();
  await expect(artist.getByRole("heading", { name: "Your page is on" })).toBeVisible();
  const address = await artist
    .getByText(/\/@[a-z0-9.-]+$/)
    .first()
    .innerText();
  const path = address.slice(address.indexOf("/@"));
  const visit = async () => (await page.request.get(path)).status();
  expect(await visit()).toBe(200);

  await tries.press("Enter");
  await expect(tries).toHaveAttribute("aria-pressed", "false");
  expect(await visit()).toBe(404);
  await hasMyPage(false);
  await tries.click();
  await expect(tries).toHaveAttribute("aria-pressed", "true");
  expect(await visit()).toBe(200);

  await page.getByRole("button", { name: `Take ${email} off the list` }).click();
  await expect(page.getByText(email)).toHaveCount(0);
  expect(await visit()).toBe(404);
  await hasMyPage(false);
  await context.close();

  // The log says what changed, and never whose address it was.
  await page.goto("/admin/audit");
  await expect(page.getByText("Changed what a tester tries · nothing any more")).toBeVisible();
  await expect(page.getByText("Changed what a tester tries · Artist page")).toBeVisible();
  await expect(page.getByText(email)).toHaveCount(0);
});
