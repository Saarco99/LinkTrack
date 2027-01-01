import { randomInt } from "node:crypto";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { setPlatformAccess } from "./support/admin";
import { createArtistPage } from "./support/artist-page";
import { signInAs, signInAsNewMember } from "./support/member";
import { unreadableText } from "./support/readable";

// "Report this page" on an artist page, and what an admin does about it (ADR-0010).

const PHONE = { width: 390, height: 844 };
const SMALL_PHONE = { width: 320, height: 640 };
const COMPUTER = { width: 1280, height: 860 };

/** Somebody at an address of their own, because one address may only send a few reports. */
const visitor = async (browser: Browser, options: { scripts?: boolean } = {}) =>
  browser.newContext({
    javaScriptEnabled: options.scripts ?? true,
    viewport: PHONE,
    extraHTTPHeaders: {
      "X-Forwarded-For": `198.51.${randomInt(1, 255)}.${randomInt(1, 255)}`,
    },
  });

const sendReport = async (page: Page, path: string, words: string) => {
  await page.goto(`${path}/report`);
  await page.getByLabel("It pretends to be somebody else").check();
  await page.getByLabel("Tell us more").fill(words);
  await page.getByRole("button", { name: "Send report" }).click();
};

test("a visitor reports a page with the keyboard alone, without JavaScript and without a cookie", async ({
  browser,
}) => {
  const { path } = await createArtistPage();
  const context = await visitor(browser, { scripts: false });
  const page = await context.newPage();
  const focus = page.locator(":focus");
  const press = (...keys: string[]) =>
    keys.reduce((before, key) => before.then(() => page.keyboard.press(key)), Promise.resolve());

  await page.goto(path);
  await page.getByRole("link", { name: "Report this page" }).focus();
  await press("Enter");
  await expect(page.getByRole("heading", { name: "Report this page" })).toBeVisible();
  await expect(
    page.getByText(`You report the page of Nova Lights (${path.slice(1)})`),
  ).toBeVisible();

  // Something else needs words. The address for an answer is not one.
  await page.getByLabel("Something else").focus();
  await press("Space", "Tab", "Tab");
  await expect(focus).toHaveAttribute("name", "email");
  await page.keyboard.type("mara");
  await press("Tab", "Enter");
  await expect(page.getByRole("alert")).toContainText("Your report is not sent yet.");
  const words = page.getByLabel("Tell us more");
  await expect(words).toBeFocused();
  await expect(words).toHaveAccessibleDescription(/Write a few words about it\./);
  await expect(page.getByLabel("Something else")).toBeChecked();
  await expect(page.getByLabel(/^Your email address/)).toHaveValue("mara");
  await expect(page.getByText("Enter an email address like")).toBeVisible();
  await page.screenshot({
    path: test.info().outputPath("report-mistakes-390.png"),
    fullPage: true,
  });

  await page.keyboard.type("The picture is mine.");
  await press("Tab", "ControlOrMeta+a");
  await page.keyboard.type("mara@example.com");
  await press("Tab", "Enter");
  await expect(page.getByRole("heading", { name: "Thank you" })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("report-sent-390.png") });
  // A reload sends nothing again.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Thank you" })).toBeVisible();
  expect(await context.cookies()).toEqual([]);
  await context.close();
});

test("the form fits small phones and runs from right to left", async ({ browser }) => {
  const { path } = await createArtistPage({ name: "A Very Long Name Of An Artist Who Plays" });
  const context = await visitor(browser);
  const page = await context.newPage();
  await page.goto(`${path}/report`);
  for (const dir of ["ltr", "rtl"]) {
    await page.evaluate((value) => document.documentElement.setAttribute("dir", value), dir);
    for (const size of [PHONE, SMALL_PHONE, COMPUTER]) {
      await page.setViewportSize(size);
      const wider = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      await expect.poll(wider).toBeLessThanOrEqual(0);
      expect(await unreadableText(page)).toEqual([]);
      await page.screenshot({
        path: test.info().outputPath(`report-${size.width}-${dir}.png`),
        fullPage: true,
      });
    }
  }
  await context.close();
});

test("one visitor can only send a few, and keeps their words", async ({ browser }) => {
  const { path } = await createArtistPage();
  const context = await visitor(browser);
  const page = await context.newPage();
  for (let sent = 1; sent <= 5; sent++) {
    await sendReport(page, path, `Number ${sent}`);
    await expect(page.getByRole("heading", { name: "Thank you" })).toBeVisible();
  }
  await sendReport(page, path, "One more");
  await expect(page.getByRole("alert")).toContainText("try again tomorrow");
  await expect(page.getByLabel("Tell us more")).toHaveValue("One more");
  await context.close();

  // Another site cannot send them with the browsers of its visitors.
  const forged = await (
    await visitor(browser)
  ).request.post(`${path}/report`, {
    form: { reason: "illegal" },
    headers: { "Sec-Fetch-Site": "cross-site" },
    maxRedirects: 0,
  });
  expect(forged.status()).toBe(303);
  expect(forged.headers().location).toBe(`${path}/report`);
});

test("an admin takes a page down and brings it back, and the artist reads why", async ({
  browser,
  page,
}) => {
  const artist = await createArtistPage({
    parts: [{ kind: "link", title: "Drum pack", url: "https://shop.example.com/drums" }],
  });
  const outside = await visitor(browser);
  const somebody = await outside.newPage();
  await sendReport(somebody, artist.path, "I am the real Nova.");
  await expect(somebody.getByRole("heading", { name: "Thank you" })).toBeVisible();

  const { userId } = await signInAsNewMember(page, { ownWorkspace: true });
  await setPlatformAccess(userId, { admin: true, twoFactor: true });
  await page.goto("/admin/artist-pages");
  const card = page.getByRole("article").filter({ hasText: artist.path.slice(1) });
  await expect(card).toContainText("It pretends to be somebody else");
  await expect(card).toContainText("I am the real Nova.");
  await expect(card.getByRole("link", { name: "Open the page" })).toHaveAttribute(
    "href",
    artist.path,
  );
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 860 });
    const wider = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    await expect.poll(wider).toBeLessThanOrEqual(0);
    await card.screenshot({ path: test.info().outputPath(`admin-reports-${width}.png`) });
  }
  await card.getByLabel("Reason for the artist").fill("This name belongs to somebody else.");
  await card.getByRole("button", { name: "Take the page down" }).click();
  await expect(card).toHaveCount(0);

  // Exactly the answer for an address that nobody ever had.
  const gone = await outside.request.get(artist.path);
  const never = await outside.request.get("/@nobody-ever-had-this");
  const withoutNonce = async (answer: typeof gone) =>
    (await answer.text()).replace(/nonce="[^"]*"/g, "");
  expect(gone.status()).toBe(404);
  expect(await withoutNonce(gone)).toBe(await withoutNonce(never));
  expect((await outside.request.get(`${artist.path}/report`)).status()).toBe(404);

  const own = await browser.newContext({ viewport: PHONE });
  const editor = await own.newPage();
  await signInAs(editor, artist.userId);
  await editor.goto("/settings/artist-page");
  const status = editor.getByRole("region", { name: "LinkTrack took your page down" });
  await expect(status).toContainText("Why: This name belongs to somebody else.");
  await expect(status.getByRole("link", { name: "Write to us" })).toBeVisible();
  await expect(editor.getByRole("button", { name: "Turn on my page" })).toHaveCount(0);
  await status.screenshot({ path: test.info().outputPath("taken-down-editor-390.png") });
  await editor.getByRole("button", { name: /^Drum pack/ }).click();
  await editor.getByLabel("Words on the button").fill("Better drum pack");
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor.getByText("Saved. Your page is still down.")).toBeVisible();

  await page.getByRole("link", { name: "Decided" }).click();
  await expect(card).toContainText("Taken down by us");
  const [now] = await Promise.all([
    page.waitForEvent("popup"),
    card.getByRole("link", { name: "See it as it is now" }).click(),
  ]);
  await expect(now.getByRole("link", { name: "Better drum pack" })).toBeVisible();
  // Only for admins: for everybody else this address is none.
  expect((await own.request.get(now.url())).status()).toBe(404);
  await now.close();

  await card.getByRole("button", { name: "Bring the page back" }).click();
  await expect(card).toContainText("Everybody can open it");
  expect((await outside.request.get(artist.path)).status()).toBe(200);
  await editor.reload();
  await expect(editor.getByRole("heading", { name: "Your page is on" })).toBeVisible();

  await page.goto("/admin/audit");
  await expect(page.getByText(`Artist page taken down · ${artist.path.slice(1)}`)).toBeVisible();
  await expect(page.getByText(`Artist page brought back · ${artist.path.slice(1)}`)).toBeVisible();
  await own.close();
  await outside.close();
});
