import { readFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { expect, test, type Page } from "@playwright/test";
import sharp from "sharp";
import { artistPage } from "@/server/db/schema";
import { readQr } from "../support/read-qr";
import { createArtistPage, squarePicture, withDatabase } from "./support/artist-page";
import { signInAs } from "./support/member";
import { unreadableText } from "./support/readable";

// An artist page in a chat, in the window to share, and on a flyer (#386).

const PHONE = { width: 390, height: 844 };
const SMALL_PHONE = { width: 320, height: 640 };
const COMPUTER = { width: 1280, height: 860 };
const shareButton = (page: Page) => page.getByRole("button", { name: "Share", exact: true });

const contentOf = (html: string, name: string) =>
  new RegExp(`<meta (?:property|name)="${name}" content="([^"]*)"`).exec(html)?.[1];

const changePage = (workspaceId: string, values: Partial<typeof artistPage.$inferInsert>) =>
  withDatabase((db) =>
    db.update(artistPage).set(values).where(eq(artistPage.workspaceId, workspaceId)).then(),
  );

test("a chat shows the page with its name and its picture", async ({
  page,
  request,
  baseURL,
}, info) => {
  const { path, workspaceId } = await createArtistPage({
    look: "headliner",
    picture: await squarePicture(page),
    bio: "Melodic house and late trains.",
  });
  const ask = async () =>
    (await request.get(path, { headers: { "User-Agent": "WhatsApp/2.24.6.77 A" } })).text();
  const html = await ask();
  expect(contentOf(html, "og:title")).toBe("Nova Lights");
  expect(contentOf(html, "og:description")).toBe("Melodic house and late trains.");
  const address = contentOf(html, "og:image") ?? "";
  expect(address).toMatch(new RegExp(`^${baseURL}${path}/card\\?v=`));

  const picture = await request.get(address);
  expect(picture.status()).toBe(200);
  expect(picture.headers()["content-type"]).toBe("image/jpeg");
  const body = await picture.body();
  await sharp(body).toFile(info.outputPath("share-chat-picture.jpg"));
  const { width, height } = await sharp(body).metadata();
  expect({ width, height }).toEqual({ width: 1200, height: 630 });
  // The yellow circle in the middle of the photo.
  const middle = { left: 860, top: 270, width: 10, height: 10 };
  const { dominant } = await sharp(await sharp(body).extract(middle).toBuffer()).stats();
  expect(dominant.r).toBeGreaterThan(220);
  expect(dominant.b).toBeLessThan(140);

  // Another colour is another picture, so a chat asks again.
  await changePage(workspaceId, { accent: "#63e0c4" });
  expect(contentOf(await ask(), "og:image")).not.toBe(address);

  // Gone with the page, whoever still has the address of it.
  await changePage(workspaceId, { isOn: false });
  expect((await request.get(address)).status()).toBe(404);
  await changePage(workspaceId, { isOn: true });
  expect((await request.get(address)).status()).toBe(200);
});

for (const look of ["classic", "headliner"] as const) {
  test(`the button to share has its place in the look "${look}"`, async ({ page }, info) => {
    const picture = await squarePicture(page);
    for (const [name, dir] of [
      ["Nova Lights", "ltr"],
      ["נובה לייטס", "rtl"],
    ] as const) {
      const { path } = await createArtistPage({ name, look, picture });
      for (const size of [SMALL_PHONE, PHONE, COMPUTER]) {
        await page.setViewportSize(size);
        await page.goto(path);
        const box = await shareButton(page).boundingBox();
        expect(box!.height).toBeGreaterThanOrEqual(44);
        const toTheEdge = dir === "ltr" ? size.width - box!.x - box!.width : box!.x;
        expect(toTheEdge).toBeLessThan(40);
        await page.screenshot({
          path: info.outputPath(`share-${look}-${size.width}-${dir}.png`),
        });
      }
    }
    await page.keyboard.press("Tab");
    await expect(shareButton(page)).toBeFocused();
    expect(await unreadableText(page)).toEqual([]);
  });
}

test("Share opens the phone's own window", async ({ page, baseURL }) => {
  const { path } = await createArtistPage();
  await page.addInitScript(() => {
    const shared: ShareData[] = [];
    Object.assign(window, { shared });
    navigator.share = (data) => {
      shared.push(data ?? {});
      // As when somebody closes the window again.
      return Promise.reject(new DOMException("closed", "AbortError"));
    };
  });
  await page.goto(path);
  await shareButton(page).click();
  expect(await page.evaluate(() => (window as unknown as { shared: ShareData[] }).shared)).toEqual([
    { title: "Nova Lights", url: `${baseURL}${path}` },
  ]);
  await expect(page.locator(".sh [role=status]")).toBeEmpty();
});

test("Share copies the address where there is no such window", async ({
  page,
  context,
  baseURL,
}, info) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const { path } = await createArtistPage({
    look: "headliner",
    picture: await squarePicture(page),
  });
  await page.addInitScript(() => Object.defineProperty(navigator, "share", { value: undefined }));
  await page.setViewportSize(SMALL_PHONE);
  await page.goto(path);
  await shareButton(page).click();
  await expect(page.getByText("Address copied")).toBeVisible();
  await page.screenshot({ path: info.outputPath("share-copied-320.png") });
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${baseURL}${path}`);

  // A browser that does not let a page copy shows the address instead.
  await page.evaluate(() => {
    navigator.clipboard.writeText = () => Promise.reject(new Error("not allowed"));
  });
  await shareButton(page).click();
  await expect(page.getByText(`${baseURL}${path}`)).toBeVisible();
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("there is no button to share", async ({ page }) => {
    const { path } = await createArtistPage();
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1, name: "Nova Lights" })).toBeVisible();
    await expect(shareButton(page)).toHaveCount(0);
  });
});

test("the QR code leads to the address of now", async ({ page, baseURL }, info) => {
  const { userId, address, workspaceId } = await createArtistPage();
  await signInAs(page, userId);
  await page.goto("/settings/artist-page");
  await page.getByRole("tab", { name: "Address" }).click();
  const code = page.getByRole("img", { name: new RegExp(`/@${address}$`) });
  await expect(code).toBeVisible();
  await expect
    .poll(() => code.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0);

  const save = async (name: string) => {
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("link", { name }).click(),
    ]);
    const { text } = await readQr(await readFile(await download.path()));
    return { name: download.suggestedFilename(), text };
  };
  expect(await save("Save as a picture (PNG)")).toEqual({
    name: `linktrack-${address}.png`,
    text: `${baseURL}/@${address}`,
  });
  expect(await save("Save for print (SVG)")).toEqual({
    name: `linktrack-${address}.svg`,
    text: `${baseURL}/@${address}`,
  });
  for (const size of [COMPUTER, PHONE, SMALL_PHONE]) {
    await page.setViewportSize(size);
    const section = page.getByRole("region", { name: "QR code for flyers" });
    await section.scrollIntoViewIfNeeded();
    await section.screenshot({ path: info.outputPath(`code-${size.width}.png`) });
  }

  const next = `nova.${Date.now().toString(36)}`;
  await page.getByLabel("The address of your page").fill(next);
  await page.getByRole("button", { name: "Change address" }).click();
  await expect(page.getByRole("img", { name: new RegExp(`/@${next}$`) })).toBeVisible();
  expect((await save("Save as a picture (PNG)")).text).toBe(`${baseURL}/@${next}`);

  await changePage(workspaceId, { isOn: false });
  await page.reload();
  await page.getByRole("tab", { name: "Address" }).click();
  await expect(page.getByText("Your page is off, so this code leads nowhere yet.")).toBeVisible();
});

test("the QR code is only for the artist", async ({ request }) => {
  expect((await request.get("/api/artist-page/code?format=png")).status()).toBe(401);
});
