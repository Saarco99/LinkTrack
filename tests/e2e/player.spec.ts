import { expect, test } from "@playwright/test";
import type { Page, TestInfo } from "@playwright/test";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { storeStreamCopy } from "./support/stream-copy";
import { query } from "./support/campaign-message";
import { pulseWav } from "./support/audio";
import { readListenLink, seedListenLinkForTrack } from "./support/listening";

test.skip(
  !canReachDatabase || !!process.env.E2E_EXTERNAL_BASE_URL,
  "needs the suite's isolated database and app to upload audio",
);

async function createPlayableTrack(page: Page, title: string) {
  await page.goto("/tracks/new");
  await page.getByLabel("Title", { exact: true }).fill(title);
  await page.getByRole("button", { name: "Create track" }).click();
  await expect(page).toHaveURL(/\/tracks\/[0-9a-f-]{36}$/);
  const trackId = page.url().split("/").at(-1) ?? "";
  const fileInput = page.locator('input[type="file"]');
  await fileInput.setInputFiles({
    name: `${title.toLowerCase().replaceAll(" ", "-")}.wav`,
    mimeType: "audio/wav",
    buffer: pulseWav(20),
  });
  const inlineSlider = page.getByRole("slider", { name: `Position in ${title}` });
  await expect(inlineSlider).toHaveAttribute("aria-valuetext", "0:00 of 0:20");
  return trackId;
}

test("the app player keeps its queue and settings across navigation", async ({
  page,
  browser,
}, testInfo) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const firstTrackId = await createPlayableTrack(page, "First Echo");
  await createPlayableTrack(page, "Second Echo");

  await page.goto("/tracks");
  const tracks = page.getByRole("main").getByRole("listitem");
  await expect(tracks.nth(0)).toContainText("Second Echo");
  await expect(tracks.nth(1)).toContainText("First Echo");

  await page.getByRole("button", { name: "Play Second Echo" }).click();
  const mini = page.getByRole("region", { name: "Mini player" });
  await expect(mini).toBeVisible();
  await expect(mini.getByRole("link", { name: "Open Second Echo" })).toBeVisible();
  await expect(mini.getByRole("button", { name: "Pause Second Echo" })).toBeVisible();

  await page.getByRole("link", { name: "Home", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(mini).toBeVisible();
  const position = mini.getByRole("slider", { name: "Position in Second Echo" });
  await expect
    .poll(async () => Number(await position.getAttribute("aria-valuenow")))
    .toBeGreaterThan(0);
  // Drawn about 10 times a second, not on every frame: a phone pays for each one.
  const drawings = await position.locator("canvas").evaluate(
    (canvas: HTMLCanvasElement) =>
      new Promise<number>((done) => {
        const context = canvas.getContext("2d");
        if (!context) return done(-1);
        let count = 0;
        const setTransform = context.setTransform.bind(context);
        context.setTransform = (...args: unknown[]) => {
          count += 1;
          Reflect.apply(setTransform, null, args);
        };
        setTimeout(() => done(count), 2000);
      }),
  );
  expect(drawings).toBeGreaterThan(5);
  expect(drawings).toBeLessThan(30);
  if (process.env.CAPTURE_SCREENSHOTS === "1") {
    await page.screenshot({ path: testInfo.outputPath("mini-player-desktop.png") });
  }

  await mini.getByRole("button", { name: "Next track" }).click();
  await expect(mini.getByRole("link", { name: "Open First Echo" })).toBeVisible();
  await mini.getByRole("button", { name: "Previous track" }).click();
  await expect(mini.getByRole("link", { name: "Open Second Echo" })).toBeVisible();

  // Paused at the start, so the position moves only with the buttons: while
  // playing, it would run on between a press and the check.
  await mini.getByRole("button", { name: "Pause Second Echo" }).click();
  const secondPosition = mini.getByRole("slider", { name: "Position in Second Echo" });
  await secondPosition.press("Home");
  await expect(secondPosition).toHaveAttribute("aria-valuenow", "0");
  await mini.getByRole("button", { name: "Skip forward 10 seconds" }).click();
  await expect(secondPosition).toHaveAttribute("aria-valuenow", "10");
  await mini.getByRole("button", { name: "Skip back 10 seconds" }).click();
  await expect(secondPosition).toHaveAttribute("aria-valuenow", "0");
  await mini.getByRole("button", { name: "Play Second Echo" }).click();

  const volume = mini.getByRole("slider", { name: "Volume" });
  await volume.press("ArrowUp");
  await expect(volume).toHaveAttribute("aria-valuenow", "85");
  await mini.getByRole("button", { name: "Mute" }).click();
  await expect(mini.getByRole("button", { name: "Unmute" })).toBeVisible();

  await page.getByRole("link", { name: "Tracks", exact: true }).click();
  await page.getByRole("heading", { name: "Tracks" }).click();
  await page.keyboard.press("Space");
  await expect(mini.getByRole("button", { name: "Play Second Echo" })).toBeVisible();
  await page.keyboard.press("Space");
  await expect(mini.getByRole("button", { name: "Pause Second Echo" })).toBeVisible();

  // A text field takes the space itself; the player keeps playing.
  await page.getByRole("link", { name: "Contacts", exact: true }).click();
  await page.getByRole("link", { name: "New contact" }).click();
  const name = page.getByLabel("Name", { exact: true });
  await name.focus();
  await page.keyboard.press("Space");
  await expect(name).toHaveValue(" ");
  await expect(mini.getByRole("button", { name: "Pause Second Echo" })).toBeVisible();

  await page.reload();
  await page.goto("/tracks");
  await page.getByRole("button", { name: "Play Second Echo" }).click();
  const restored = page.getByRole("region", { name: "Mini player" });
  await expect(restored.getByRole("slider", { name: "Volume" })).toHaveAttribute(
    "aria-valuenow",
    "85",
  );
  await expect(restored.getByRole("button", { name: "Unmute" })).toBeVisible();
  await restored.getByRole("button", { name: "Close mini player" }).click();
  await expect(restored).toHaveCount(0);

  await storeStreamCopy(workspaceId, firstTrackId, pulseWav(20));
  const { token, linkId } = await seedListenLinkForTrack(workspaceId, firstTrackId);
  const visitorContext = await browser.newContext();
  try {
    const visitor = await visitorContext.newPage();
    await visitor.goto(`/l/${token}`);
    await expect(visitor.getByRole("region", { name: "Mini player" })).toHaveCount(0);
    await expect(visitor.getByRole("slider", { name: "Position in First Echo" })).toBeVisible();
    // The uploaded file's start loads with the page, so play starts at once,
    // and loading it is no play.
    await expect
      .poll(() => visitor.locator("audio").evaluate((audio: HTMLAudioElement) => audio.readyState))
      .toBeGreaterThanOrEqual(1);
    await visitor.waitForTimeout(1000);
    expect((await readListenLink(linkId)).link?.plays).toBe(0);
    // Next.js keeps an empty alert for its route announcements.
    await expect(visitor.getByRole("alert").filter({ hasText: /\S/ })).toHaveCount(0);
  } finally {
    await visitorContext.close();
  }
});

/** Where the app player's sound is, in seconds, whatever the page shows. */
const soundAt = (page: Page) =>
  page.locator("audio[aria-hidden]").evaluate((audio: HTMLAudioElement) => audio.currentTime);

test("the best moment plays a paused track, and a press on its waveform does not", async ({
  page,
}) => {
  await signInAsNewMember(page, { ownWorkspace: true });
  const trackId = await createPlayableTrack(page, "Moment Echo");
  await query("update track set highlight_seconds = 8 where id = $1", [trackId]);
  await page.goto(`/tracks/${trackId}`);
  const main = page.getByRole("main");
  await main.getByRole("button", { name: "Play Moment Echo" }).click();
  await main.getByRole("button", { name: "Pause Moment Echo" }).click();
  await expect(main.getByRole("button", { name: "Play Moment Echo" })).toBeVisible();

  await main.getByRole("slider", { name: "Position in Moment Echo" }).click();
  await page.waitForTimeout(500);
  await expect(main.getByRole("button", { name: "Play Moment Echo" })).toBeVisible();
  expect(await soundAt(page)).toBeCloseTo(10, 0);

  await main.getByRole("button", { name: "Jump to the best moment (0:08)" }).click();
  await expect(main.getByRole("button", { name: "Pause Moment Echo" })).toBeVisible();
  await expect.poll(() => soundAt(page)).toBeGreaterThan(8);
  expect(await soundAt(page)).toBeLessThan(10);
});

test("a jump right after Pause leaves the app player paused", async ({ page }) => {
  await signInAsNewMember(page, { ownWorkspace: true });
  await createPlayableTrack(page, "Quick Echo");
  await page.getByRole("main").getByRole("button", { name: "Play Quick Echo" }).click();
  const mini = page.getByRole("region", { name: "Mini player" });
  await expect(mini.getByRole("button", { name: "Pause Quick Echo" })).toBeVisible();

  // Far enough that a jump to the start has to move the sound as well.
  const position = mini.getByRole("slider", { name: "Position in Quick Echo" });
  await position.press("ArrowRight");
  await position.press("ArrowRight");
  await expect
    .poll(async () => Number(await position.getAttribute("aria-valuenow")))
    .toBeGreaterThanOrEqual(10);

  // Both in one go, before the page has heard that the music stopped.
  await mini.evaluate((player) => {
    player.querySelector<HTMLButtonElement>('button[aria-label="Pause Quick Echo"]')?.click();
    player
      .querySelector('[role="slider"][aria-label="Position in Quick Echo"]')
      ?.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
  });
  await page.waitForTimeout(500);
  await expect(mini.getByRole("button", { name: "Play Quick Echo" })).toBeVisible();
  await expect(position).toHaveAttribute("aria-valuenow", "0");
  expect(await soundAt(page)).toBe(0);

  // The jump itself still works, and playing goes on from there.
  await position.press("ArrowRight");
  await expect(position).toHaveAttribute("aria-valuenow", "5");
  await mini.getByRole("button", { name: "Play Quick Echo" }).click();
  await position.press("ArrowRight");
  await expect(mini.getByRole("button", { name: "Pause Quick Echo" })).toBeVisible();
  await expect
    .poll(async () => Number(await position.getAttribute("aria-valuenow")))
    .toBeGreaterThanOrEqual(10);
});

test("capture the mini player at iPhone 13 viewport", async ({ browser }, testInfo: TestInfo) => {
  test.skip(process.env.CAPTURE_SCREENSHOTS !== "1", "opt-in visual check");
  const phone = await browser.newPage({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  });
  try {
    await signInAsNewMember(phone, { ownWorkspace: true });
    await createPlayableTrack(phone, "Phone Echo");
    await phone.goto("/tracks");
    await phone.getByRole("button", { name: "Play Phone Echo" }).click();
    const mini = phone.getByRole("region", { name: "Mini player" });
    await expect(mini).toBeVisible();
    await expect(mini.getByRole("slider", { name: "Volume" })).toBeVisible();
    await phone.screenshot({ path: testInfo.outputPath("mini-player-iphone-13.png") });
  } finally {
    await phone.close();
  }
});
