import { expect, test, type Locator, type Page } from "@playwright/test";
import { artistProfile, track, trackReleaseLink, type ArtistLinks } from "@/server/db/schema";
import { createArtistPage, squarePicture, withDatabase } from "./support/artist-page";
import { signInAsNewMember } from "./support/member";
import { hidePreview, showPreview } from "./support/phone-preview";
import { unreadableText } from "./support/readable";

// The editor of the artist's page, at Artist page in the menu (ADR-0010).

const PHONE = { width: 390, height: 844 };
const SMALL_PHONE = { width: 320, height: 640 };
const COMPUTER = { width: 1280, height: 860 };
const EDITOR = "/settings/artist-page";

const dayFromNow = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

const button = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name, exact: true });
const tab = (page: Page, name: string) => page.getByRole("tab", { name, exact: true });
/** The names of the parts, top to bottom. */
const partNames = (page: Page) => page.locator("[data-part] [data-focus^='open:'] bdi");
const thePage = (page: Page) => page.frameLocator("iframe[title='Preview of your page']");

async function signInAsArtist(page: Page): Promise<string> {
  const { workspaceId } = await signInAsNewMember(page, {
    ownWorkspace: true,
    name: "Nova Lights",
  });
  const links: ArtistLinks = { soundcloud: "https://soundcloud.com/linktrack-seed" };
  await withDatabase(async (db) => {
    await db
      .insert(artistProfile)
      .values({ workspaceId, displayName: "Nova Lights", bio: "Techno from Rotterdam.", links });
    const tracks = await db
      .insert(track)
      .values([
        { workspaceId, title: "Night Drive", status: "released" },
        { workspaceId, title: "Secret Weapon", status: "unreleased" },
      ])
      .returning({ id: track.id });
    await db.insert(trackReleaseLink).values({
      workspaceId,
      trackId: tracks[0]!.id,
      position: 1,
      url: "https://nova-lights.bandcamp.com/track/night-drive",
    });
  });
  return workspaceId;
}

async function makePage(page: Page): Promise<string> {
  await page.goto(EDITOR);
  await button(page, "Make my page").click();
  await expect(page.getByRole("heading", { name: "Your page is off" })).toBeVisible();
  const address = await page.getByText(/\/@nova-lights-\d{4}$/).textContent();
  return address!.slice(address!.indexOf("/"));
}

async function addPart(page: Page, kind: string): Promise<void> {
  await button(page, "Add to your page").click();
  await page
    .getByRole("group", { name: "Add to your page" })
    .getByRole("button", { name: new RegExp(`^${kind}`) })
    .click();
}

async function addLink(page: Page, words: string, url: string): Promise<void> {
  await addPart(page, "Link");
  await page.getByLabel("Words on the button").fill(words);
  await page.getByLabel("Link", { exact: true }).fill(url);
}

async function save(page: Page): Promise<void> {
  await button(page, "Save").click();
  await expect(page.getByRole("status").filter({ hasText: /^Saved\./ })).toBeVisible();
}

/** Goes there with the Tab key alone, as somebody without a mouse does. */
async function tabTo(page: Page, target: Locator): Promise<void> {
  await expect(target).toBeVisible();
  for (let presses = 0; presses < 80; presses += 1) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
}

const noSidewaysScroll = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth))
    .toBeLessThanOrEqual(0);

test("an artist makes a page with the keyboard alone, and everybody can open it", async ({
  page,
  browser,
}) => {
  await signInAsArtist(page);
  await page.getByRole("link", { name: "Artist page" }).click();
  await expect(page).toHaveURL(new RegExp(`${EDITOR}$`));
  await tabTo(page, button(page, "Make my page"));
  await page.keyboard.press("Enter");

  await tabTo(page, button(page, "Add to your page"));
  await page.keyboard.press("Enter");
  // The first choice has the focus. Release is the second.
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  const choice = page.getByLabel("Track", { exact: true });
  await expect(choice).toBeFocused();
  // Only what is out can be chosen.
  await expect(choice.locator("option")).toHaveText(["Choose a track", "Night Drive"]);
  await page.keyboard.type("Night Drive");
  await expect(page.getByText("1 shop comes with it.")).toBeVisible();

  await tabTo(page, button(page, "Add to your page"));
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Words on the button")).toBeFocused();
  await page.keyboard.type("Drum pack");
  await page.keyboard.press("Tab");
  await page.keyboard.type("shop.example.com/drums");
  await tabTo(page, button(page, "Move up"));
  await page.keyboard.press("Enter");
  await expect(partNames(page)).toHaveText(["Drum pack", "Night Drive"]);
  await expect(button(page, "Move up")).toBeFocused();
  await expect(page.getByText("Drum pack is now number 1 of 2.")).toBeAttached();

  // Turning it on keeps what is on the screen first.
  const turnOn = button(page, "Turn on my page");
  await turnOn.focus();
  await page.keyboard.press("Enter");
  const isOn = page.getByRole("heading", { name: "Your page is on" });
  await expect(isOn).toBeFocused();
  await page.keyboard.press("Tab");
  const address = await page.locator("a:focus").getAttribute("href");

  const somebody = await browser.newContext();
  const visitor = await somebody.newPage();
  await visitor.goto(address!);
  await expect(visitor.getByRole("heading", { level: 1 })).toHaveText("Nova Lights");
  await expect(visitor.getByRole("link", { name: "Drum pack" })).toHaveAttribute(
    "href",
    "https://shop.example.com/drums",
  );
  await visitor.getByText("Night Drive").first().click();
  await expect(visitor.getByRole("link", { name: /Bandcamp/ })).toBeVisible();

  await button(page, "Turn off").click();
  await expect(page.getByRole("heading", { name: "Your page is off" })).toBeFocused();
  expect((await visitor.goto(address!))?.status()).toBe(404);
  await somebody.close();
});

test("the preview follows every letter, and nothing is kept before Save", async ({ page }) => {
  await page.setViewportSize(COMPUTER);
  await signInAsArtist(page);
  await makePage(page);
  const preview = thePage(page);
  await expect(preview.getByRole("heading", { name: "Nova Lights" })).toBeVisible();

  await addLink(page, "Drum pack", "http://shop.example.com/drums");
  await expect(preview.getByText("Drum pack")).toBeVisible();
  await button(page, "Save").click();
  const wrong = page.getByLabel("Link", { exact: true });
  await expect(wrong).toBeFocused();
  await expect(wrong).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByRole("alert").filter({ hasText: "Look at the red lines" })).toBeVisible();
  // A link that was meant for one person is no link for a page.
  await wrong.fill("https://soundcloud.com/nova-lights/night-drive/s-SeCrEt42");
  await button(page, "Save").click();
  await expect(page.getByText("This link is private, and everybody can see")).toBeVisible();
  await expect(wrong).toBeFocused();
  await wrong.fill("https://shop.example.com/drums");
  await page.getByLabel("Choose a picture").setInputFiles({
    name: "drums.webp",
    mimeType: "image/webp",
    buffer: await squarePicture(page),
  });
  await expect(button(page, "Change picture")).toBeVisible();
  await expect(preview.locator("li img, a img").first()).toBeVisible();

  await addPart(page, "Shows");
  await page.getByLabel("Day", { exact: true }).fill(dayFromNow(20));
  await page.getByLabel("Club or festival").fill("Halle Nord");
  await expect(preview.getByText(/Halle Nord/).first()).toBeVisible();

  // Leaving asks first, because nothing was saved.
  await page.getByRole("link", { name: "Change profile" }).click();
  const leave = page.getByRole("alertdialog", { name: "Leave without saving?" });
  await expect(leave).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(leave).toBeHidden();

  await save(page);
  await page.reload();
  await expect(partNames(page)).toHaveText(["Drum pack", "Shows"]);
  const picture = preview.locator("li img, a img").first();
  await expect
    .poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBe(256);
});

test("parts are dragged, switched off, deleted and brought back", async ({ page }) => {
  await page.setViewportSize(COMPUTER);
  await signInAsArtist(page);
  await makePage(page);
  for (const name of ["One", "Two", "Three"]) {
    await addLink(page, name, `https://example.com/${name.toLowerCase()}`);
  }
  await expect(partNames(page)).toHaveText(["One", "Two", "Three"]);
  await button(page, /^Three/).click();

  const rows = page.locator("[data-part]");
  const handle = (await rows.nth(2).getByTitle("Drag to change the order").boundingBox())!;
  const first = (await rows.nth(0).boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2, first.y + first.height / 2, { steps: 12 });
  await page.mouse.up();
  await expect(partNames(page)).toHaveText(["Three", "One", "Two"]);

  await page.getByRole("switch", { name: "Show One" }).press("Space");
  await expect(rows.nth(1)).toContainText("Link · Off");
  await expect(thePage(page).getByText("One", { exact: true })).toHaveCount(0);

  await button(page, /^One/).click();
  await button(page, "Delete").click();
  await expect(partNames(page)).toHaveText(["Three", "Two"]);
  await expect(button(page, "Undo")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(partNames(page)).toHaveText(["Three", "One", "Two"]);

  // One link stands out: the last choice.
  await page.getByLabel("Make it stand out").check();
  await button(page, /^Two/).click();
  await page.getByLabel("Make it stand out").check();
  await expect(page.getByText("Stands out", { exact: false }).first()).toBeVisible();
  await save(page);
  await page.reload();
  await expect(page.locator("[data-part]").filter({ hasText: "Stands out" })).toHaveCount(1);
  await expect(partNames(page)).toHaveText(["Three", "One", "Two"]);
});

test("the look, the colour and the address", async ({ page, request }) => {
  await page.setViewportSize(COMPUTER);
  await signInAsArtist(page);
  const first = await makePage(page);
  await tab(page, "Page").press("ArrowRight");
  await expect(page.getByRole("radio", { name: /^Classic/ })).toBeChecked();
  await page.getByRole("radio", { name: /^Classic/ }).press("ArrowRight");
  await expect(page.getByRole("radio", { name: /^Headliner/ })).toBeChecked();
  await page.getByRole("radio", { name: "Mint" }).check({ force: true });
  await button(page, "Turn on my page").click();
  await expect(page.getByRole("heading", { name: "Your page is on" })).toBeVisible();
  const html = await (await request.get(first)).text();
  expect(html).toContain("#63e0c4");

  const other = await createArtistPage();
  await tab(page, "Address").click();
  const field = page.getByLabel("The address of your page");
  await expect(page.getByText("This is your address.")).toBeVisible();
  await field.fill(other.address);
  await expect(page.getByText("Somebody else has this one. Try another.")).toBeVisible();
  await expect(button(page, "Change address")).toBeDisabled();
  await field.fill("é!");
  await expect(field).toHaveAttribute("aria-invalid", "true");
  const wanted = `nova.${Date.now().toString(36)}`;
  await field.fill(wanted);
  await expect(page.getByText("This one is free.")).toBeVisible();
  await field.press("Enter");
  await expect(page.getByText("Your page has its new address.")).toBeVisible();
  await expect(page.getByRole("link", { name: new RegExp(`/@${wanted}$`) })).toBeVisible();
  const old = await request.get(first);
  expect(old.url()).toMatch(new RegExp(`/@${wanted}$`));
});

test("a second window does not undo what the first one saved", async ({ page }) => {
  await signInAsArtist(page);
  await makePage(page);
  const second = await page.context().newPage();
  await second.goto(EDITOR);
  await addLink(page, "From the first window", "https://example.com/first");
  await save(page);

  await addLink(second, "From the second window", "https://example.com/second");
  await button(second, "Save").click();
  await expect(second.getByText(/You saved your page in another window/)).toBeVisible();
  await button(second, "Load the page again").click();
  await expect(partNames(second)).toHaveText(["From the first window"]);
});

test("what is typed while a save runs is not lost", async ({ page }) => {
  await signInAsArtist(page);
  await makePage(page);
  await addLink(page, "First words", "https://example.com/first");
  let answerNow = () => {};
  const held = new Promise<void>((resolve) => (answerNow = resolve));
  await page.route(`**${EDITOR}`, async (route) => {
    if (route.request().method() === "POST") await held;
    await route.continue();
  });
  const sent = page.waitForRequest((request) => request.method() === "POST");
  await button(page, "Save").click();
  await sent;
  const words = page.getByLabel("Words on the button");
  await words.fill("Better words");
  const answered = page.waitForResponse((response) => response.request().method() === "POST");
  answerNow();
  await answered;
  await expect(button(page, "Save")).toBeEnabled();
  await expect(words).toHaveValue("Better words");
  await save(page);
  await page.reload();
  await expect(partNames(page)).toHaveText(["Better words"]);
});

test("on a phone, a small one and from right to left", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await signInAsArtist(page);
  await makePage(page);
  await addLink(page, "Low Tide drum pack with a long name", "https://shop.example.com/drums");
  await showPreview(page);
  await expect(thePage(page).getByText("Low Tide drum pack with a long name")).toBeVisible();
  await hidePreview(page);
  await save(page);

  for (const dir of ["ltr", "rtl"] as const) {
    await page.evaluate((value) => document.documentElement.setAttribute("dir", value), dir);
    for (const size of [PHONE, SMALL_PHONE]) {
      await page.setViewportSize(size);
      for (const name of ["Page", "Look", "Address"]) {
        await tab(page, name).click();
        await expect(tab(page, name)).toHaveAttribute("aria-selected", "true");
        await noSidewaysScroll(page);
        expect(await unreadableText(page)).toEqual([]);
        await page.screenshot({
          path: test.info().outputPath(`editor-${name.toLowerCase()}-${size.width}-${dir}.png`),
          fullPage: true,
        });
      }
    }
  }
});
