import { expect, test, type Locator, type Page } from "@playwright/test";
import { Pool } from "pg";
import { HOLD_DONE_BUZZ_MS, holdPulses } from "@/lib/hold-vibration";
import { E2E_DATABASE_URL } from "./config";
import { seedListenLinkForTrack } from "./support/listening";
import { canReachDatabase, signInAsNewMember } from "./support/member";

test.skip(
  !canReachDatabase || !!process.env.E2E_EXTERNAL_BASE_URL,
  "needs the suite's own server: the spec seeds a listening link in its database",
);

const PICTURE_SRC = /^\/artist-picture\/[A-Za-z0-9_-]{22}$/;

async function createTrack(workspaceId: string): Promise<string> {
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    const { rows } = await pool.query<{ id: string }>(
      "insert into track (workspace_id, title) values ($1, 'Night Drive') returning id",
      [workspaceId],
    );
    const id = rows[0]?.id;
    if (!id) throw new Error("could not create the track");
    return id;
  } finally {
    await pool.end();
  }
}

/** A landscape photo drawn in the browser, so no image file is committed. */
async function generatedPhoto(page: Page): Promise<Buffer> {
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 900;
    canvas.height = 600;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("no canvas");
    context.fillStyle = "#ff7a1a";
    context.fillRect(0, 0, 450, 600);
    context.fillStyle = "#3b1d6e";
    context.fillRect(450, 0, 450, 600);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("no image");
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  return Buffer.from(bytes);
}

async function loadedWidth(image: Locator): Promise<number> {
  return image.evaluate((element) =>
    element instanceof HTMLImageElement && element.complete ? element.naturalWidth : 0,
  );
}

async function fitsWidth(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
}

test("an artist adds a profile picture that shows in the app and on listening pages", async ({
  page,
  browser,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await page.goto("/settings/profile");
  await page.getByLabel("Artist name").fill("Nova Lights");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();

  // No picture yet: the initials stand in, in the sidebar and on the settings page.
  const sidebarAvatar = page.getByRole("complementary").getByRole("img", { name: "Nova Lights" });
  await expect(sidebarAvatar).toHaveText("NL");
  const picture = page.getByRole("region", { name: "Profile picture" });
  await expect(picture.getByRole("img", { name: "Nova Lights" })).toHaveText("NL");

  // Error state: a file that only claims to be a photo cannot be opened.
  const fileInput = page.getByLabel("Choose a photo");
  await fileInput.setInputFiles({
    name: "cover.png",
    mimeType: "image/png",
    buffer: Buffer.from("%PDF-1.7 not a photo"),
  });
  await expect(page.getByText("This photo could not be opened in your browser.")).toBeVisible();

  await fileInput.setInputFiles({
    name: "IMG_0042.png",
    mimeType: "image/png",
    buffer: await generatedPhoto(page),
  });
  const preview = page.getByRole("img", { name: "Preview of your profile picture" });
  await expect(preview).toBeVisible();
  await page.getByLabel("Zoom").fill("2");
  await preview.focus();
  await page.keyboard.press("ArrowLeft");
  await page.getByRole("button", { name: "Save picture" }).click();
  await expect(page.getByText("Picture saved.")).toBeVisible();
  await expect(preview).toHaveCount(0);

  // The sidebar now shows the picture, 512 px square, from LinkTrack's own origin.
  await expect(sidebarAvatar).toHaveAttribute("src", PICTURE_SRC);
  await expect.poll(() => loadedWidth(sidebarAvatar)).toBe(512);
  const src = (await sidebarAvatar.getAttribute("src")) ?? "";
  const served = await page.request.get(src);
  expect(served.status()).toBe(200);
  expect(served.headers()["content-type"]).toBe("image/webp");
  expect(served.headers()["cache-control"]).toBe("private, max-age=31536000, immutable");
  // Uploads come only from the app's own pages (no Origin here: refused).
  const forged = await page.request.put("/api/profile/picture", { data: await served.body() });
  expect(forged.status()).toBe(403);

  await page.goto("/dashboard");
  await expect(page.getByRole("main").getByRole("img", { name: "Nova Lights" })).toHaveAttribute(
    "src",
    src,
  );

  // Phone width: the top bar shows the picture and nothing scrolls sideways.
  await page.setViewportSize({ width: 390, height: 844 });
  const phoneAvatar = page.getByRole("banner").getByRole("img", { name: "Nova Lights" });
  await expect(phoneAvatar).toHaveAttribute("src", src);
  await expect(phoneAvatar).toBeInViewport();
  expect(await fitsWidth(page)).toBe(true);
  await page.goto("/settings/profile");
  await expect(picture.getByRole("img", { name: "Nova Lights" })).toHaveAttribute("src", src);
  expect(await fitsWidth(page)).toBe(true);

  // The recipient sees the same picture next to the artist's name, under the page's CSP.
  const trackId = await createTrack(workspaceId);
  const { token } = await seedListenLinkForTrack(workspaceId, trackId);
  const recipient = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const listener = await recipient.newPage();
  await listener.goto(`/l/${token}`);
  const listenAvatars = listener.getByRole("img", { name: "Nova Lights" });
  await expect(listenAvatars).toHaveCount(2);
  for (const avatar of await listenAvatars.all()) {
    await expect(avatar).toHaveAttribute("src", src);
    await expect.poll(() => loadedWidth(avatar)).toBe(512);
  }
  expect(await fitsWidth(listener)).toBe(true);
  // The page source names no workspace and no stored file.
  const html = await listener.content();
  expect(html).not.toContain(workspaceId);
  expect(html).not.toMatch(/\.(webp|jpg)\b/);

  // Removing the picture brings the initials back everywhere, and the old URL is gone.
  await page.setViewportSize({ width: 1280, height: 800 });
  // A quick press only explains; holding the button removes it.
  const remove = picture.getByRole("button", { name: "Remove", exact: true });
  // What a phone would feel: this computer cannot vibrate, so the calls are kept.
  await page.evaluate(() => {
    const calls: VibratePattern[] = [];
    Object.assign(window, { vibrations: calls });
    navigator.vibrate = (pattern: Iterable<number> | VibratePattern) =>
      calls.push(typeof pattern === "number" ? pattern : [...pattern]) > 0;
  });
  const vibrations = () =>
    page.evaluate(() => (window as unknown as { vibrations: VibratePattern[] }).vibrations);
  await remove.click();
  await expect(
    page.getByRole("status").filter({ hasText: "Hold the Remove button" }),
  ).toBeVisible();
  // Pulses from the press on, and still again at once when let go.
  expect(await vibrations()).toEqual([holdPulses(900), 0]);
  await remove.click({ delay: 1200 });
  await expect
    .poll(vibrations)
    .toEqual([holdPulses(900), 0, holdPulses(900), 0, HOLD_DONE_BUZZ_MS]);
  await expect(page.getByText("Picture removed.")).toBeVisible();
  await expect(sidebarAvatar).toHaveText("NL");
  await expect(picture.getByRole("img", { name: "Nova Lights" })).toHaveText("NL");
  expect((await page.request.get(src)).status()).toBe(404);

  await listener.reload();
  await expect(listener.getByRole("img", { name: "Nova Lights" })).toHaveText("NL");
  await recipient.close();
});
