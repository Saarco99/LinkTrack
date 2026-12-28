import { expect, test } from "@playwright/test";
import type { Page, TestInfo } from "@playwright/test";
import { canReachDatabase, signInAsNewMember } from "./support/member";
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
