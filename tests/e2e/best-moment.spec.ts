import { expect, test, type Page } from "@playwright/test";
import { Pool } from "pg";
import { E2E_DATABASE_URL } from "./config";
import { pulseWav } from "./support/audio";
import { readListenLink, seedListenLink, seedListenLinkForTrack } from "./support/listening";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { storeStreamCopy } from "./support/stream-copy";
import { pickMoment } from "./support/wheel";

/*
 * The best-moment button while the page does not know how long the file is: a
 * Dropbox link, or an upload whose length was never saved. The Dropbox file is
 * made up and answered here, so nothing ever contacts Dropbox.
 */

test.skip(
  !canReachDatabase || !!process.env.E2E_EXTERNAL_BASE_URL,
  "needs the suite's isolated database and app",
);

/** Answers the page's audio like a file host, byte ranges included. */
async function serveAudio(page: Page, file: Buffer): Promise<void> {
  await page.route(/\/l\/[^/]+\/audio/, async (route) => {
    const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers()["range"] ?? "");
    const start = Number(range?.[1] ?? 0);
    const end = range?.[2] ? Number(range[2]) : file.length - 1;
    await route.fulfill({
      status: range ? 206 : 200,
      headers: {
        "content-type": "audio/wav",
        "accept-ranges": "bytes",
        ...(range ? { "content-range": `bytes ${start}-${end}/${file.length}` } : {}),
      },
      body: file.subarray(start, end + 1),
    });
  });
}

const bestMoment = (page: Page) => page.getByRole("button", { name: /best moment/ });
const position = (page: Page) =>
  page.locator("audio").evaluate((audio: HTMLAudioElement) => audio.currentTime);
const plays = async (linkId: string) => (await readListenLink(linkId)).link?.plays;

/** Closes the page, which sends what was heard, and gives the server time to count it. */
async function leave(page: Page, linkId: string): Promise<void> {
  await expect.poll(async () => (await readListenLink(linkId)).link?.sessions).toBe(1);
  await page.close();
}

test("a Dropbox file shorter than the best moment plays from the start", async ({ page }) => {
  // The seeded best moment is 2:15.
  const { token, linkId } = await seedListenLink();
  await serveAudio(page, pulseWav(20));
  await page.goto(`/l/${token}`);
  await bestMoment(page).click();

  await expect(page.getByRole("button", { name: /^Pause Night Drive/ })).toBeVisible();
  await expect.poll(() => position(page)).toBeGreaterThan(0.2);
  expect(await position(page)).toBeLessThan(10);
  await expect(page.getByRole("slider")).toHaveAttribute("aria-valuetext", /^0:0\d of 0:20$/);
  // The length is known now, so the button has nothing left to offer.
  await expect(bestMoment(page)).toHaveCount(0);

  // What they hear from the start is a play like any other, after 5 seconds.
  expect(await plays(linkId)).toBe(0);
  await expect.poll(() => position(page), { timeout: 20_000 }).toBeGreaterThan(6.5);
  await leave(page, linkId);
  await expect.poll(() => plays(linkId)).toBe(1);
});

test("a Dropbox file longer than the best moment jumps there, and the jump is no play", async ({
  page,
}) => {
  const { token, linkId } = await seedListenLink();
  await serveAudio(page, pulseWav(150));
  await page.goto(`/l/${token}`);
  await bestMoment(page).click();
  await expect.poll(() => position(page)).toBeGreaterThan(135);
  expect(await position(page)).toBeLessThan(140);
  await page.getByRole("button", { name: /^Pause Night Drive/ }).click();
  await expect(bestMoment(page)).toBeVisible();
  await leave(page, linkId);
  await new Promise((resolve) => setTimeout(resolve, 1000));
  expect(await plays(linkId)).toBe(0);
});

test("an upload without a saved length never jumps to its end", async ({ page, browser }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await page.goto("/tracks/new");
  await page.getByLabel("Title", { exact: true }).fill("Short Edit");
  await pickMoment(page, "2:10");
  await page.getByRole("button", { name: "Create track" }).click();
  await expect(page).toHaveURL(/\/tracks\/[0-9a-f-]{36}$/);
  const trackId = page.url().split("/").at(-1) ?? "";
  await page.locator('input[type="file"]').setInputFiles({
    name: "short-edit.wav",
    mimeType: "audio/wav",
    buffer: pulseWav(20),
  });
  await expect(page.getByRole("slider", { name: "Position in Short Edit" })).toHaveAttribute(
    "aria-valuetext",
    "0:00 of 0:20",
  );
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    const forget = () =>
      pool.query("update track_audio set duration_ms = null where track_id = $1", [trackId]);
    await expect
      .poll(
        async () =>
          (
            await pool.query<{ duration_ms: number | null }>(
              "select duration_ms from track_audio where track_id = $1",
              [trackId],
            )
          ).rows[0]?.duration_ms,
      )
      .toBe(20_000);
    await forget();
  } finally {
    await pool.end();
  }

  // The artist's own player.
  await page.goto(`/tracks/${trackId}`);
  await bestMoment(page).click();
  await expect(page.getByRole("button", { name: "Pause Short Edit" }).first()).toBeVisible();
  await expect.poll(() => position(page)).toBeGreaterThan(0.2);
  expect(await position(page)).toBeLessThan(10);
  await expect(bestMoment(page)).toHaveCount(0);

  // The listening page, pressed before the file's start has loaded.
  await storeStreamCopy(workspaceId, trackId, pulseWav(20));
  const { token } = await seedListenLinkForTrack(workspaceId, trackId);
  const listener = await browser.newContext();
  try {
    const visitor = await listener.newPage();
    let release = () => {};
    const pressed = new Promise<void>((resolve) => (release = resolve));
    await visitor.route(/\/l\/[^/]+\/audio/, async (route) => {
      await pressed;
      await route.continue();
    });
    await visitor.goto(`/l/${token}`);
    await bestMoment(visitor).click();
    release();
    await expect(visitor.getByRole("button", { name: "Pause Short Edit" })).toBeVisible();
    await expect.poll(() => position(visitor)).toBeGreaterThan(0.2);
    expect(await position(visitor)).toBeLessThan(10);
    await expect(bestMoment(visitor)).toHaveCount(0);

    // Not pressed: the button goes away once the file says how long it is.
    await visitor.reload();
    await expect(bestMoment(visitor)).toHaveCount(0);

    // The same when the file is faster than the page's own code.
    let runCode = () => {};
    const lengthKnown = new Promise<void>((resolve) => (runCode = resolve));
    await visitor.route(/\/_next\/static\/.*\.js/, async (route) => {
      await lengthKnown;
      await route.continue();
    });
    await visitor.reload({ waitUntil: "commit" });
    await expect
      .poll(() =>
        visitor.evaluate(() => document.querySelector<HTMLAudioElement>("audio")?.readyState ?? 0),
      )
      .toBeGreaterThan(0);
    runCode();
    await expect(bestMoment(visitor)).toHaveCount(0);
  } finally {
    await listener.close();
  }
});
