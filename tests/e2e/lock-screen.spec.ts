import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { pulseWav } from "./support/audio";
import { seedListenLinkForTrack } from "./support/listening";
import { canReachDatabase, signInAsNewMember } from "./support/member";

test.skip(
  !canReachDatabase || !!process.env.E2E_EXTERNAL_BASE_URL,
  "needs the suite's isolated database and app to upload audio",
);

/**
 * Keeps what the page gives the phone's lock screen, so the test can read it
 * and press the lock screen's buttons as a phone would.
 */
async function watchLockScreen(context: BrowserContext) {
  await context.addInitScript(() => {
    const handlers: Record<string, ((details: object) => void) | null> = {};
    Object.assign(window, { lockScreenHandlers: handlers });
    const session = navigator.mediaSession;
    session.setActionHandler = (action, handler) => {
      handlers[action] = handler as ((details: object) => void) | null;
    };
  });
}

const lockScreen = (page: Page) =>
  page.evaluate(() => ({
    title: navigator.mediaSession.metadata?.title ?? null,
    artist: navigator.mediaSession.metadata?.artist ?? null,
    state: navigator.mediaSession.playbackState,
  }));

const press = (page: Page, action: string, details: object = {}) =>
  page.evaluate(
    ([name, extra]) => {
      const handlers = (window as unknown as { lockScreenHandlers: Record<string, unknown> })
        .lockScreenHandlers;
      const handler = handlers[name as string] as ((details: object) => void) | null;
      if (!handler) throw new Error(`no ${String(name)} button`);
      handler({ action: name, ...(extra as object) });
    },
    [action, details] as const,
  );

test("a phone's lock screen shows the track and its buttons control it", async ({
  page,
  browser,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await page.goto("/settings/profile");
  await page.getByLabel("Artist name").fill("Nova Lights");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText(/saved/i).first()).toBeVisible();

  await page.goto("/tracks/new");
  await page.getByLabel("Title", { exact: true }).fill("Lock Echo");
  await page.getByRole("button", { name: "Create track" }).click();
  await expect(page).toHaveURL(/\/tracks\/[0-9a-f-]{36}$/);
  const trackId = page.url().split("/").at(-1) ?? "";
  await page.locator('input[type="file"]').setInputFiles({
    name: "lock-echo.wav",
    mimeType: "audio/wav",
    buffer: pulseWav(20),
  });
  await expect(page.getByRole("slider", { name: "Position in Lock Echo" })).toHaveAttribute(
    "aria-valuetext",
    "0:00 of 0:20",
  );

  // The artist's own player.
  await watchLockScreen(page.context());
  await page.reload();
  await page.getByRole("button", { name: "Play Lock Echo" }).first().click();
  await expect
    .poll(() => lockScreen(page))
    .toEqual({
      title: "Lock Echo",
      artist: "Nova Lights",
      state: "playing",
    });
  await press(page, "pause");
  await expect.poll(async () => (await lockScreen(page)).state).toBe("paused");

  // A recipient's listening page.
  const recipient = await browser.newContext();
  await watchLockScreen(recipient);
  const listener = await recipient.newPage();
  const { token } = await seedListenLinkForTrack(workspaceId, trackId);
  await listener.goto(`/l/${token}`);
  await listener.getByRole("button", { name: "Play Lock Echo" }).click();
  await expect
    .poll(() => lockScreen(listener))
    .toMatchObject({
      title: "Lock Echo",
      artist: "Nova Lights",
      state: "playing",
    });
  // Dragging the lock screen's progress bar moves the music.
  await press(listener, "seekto", { seekTime: 12 });
  const position = listener.getByRole("slider", { name: "Position in Lock Echo" });
  await expect
    .poll(async () => Number(await position.getAttribute("aria-valuenow")))
    .toBeGreaterThanOrEqual(12);
  await press(listener, "seekbackward");
  await expect
    .poll(async () => Number(await position.getAttribute("aria-valuenow")))
    .toBeLessThan(10);
  await press(listener, "pause");
  await expect.poll(async () => (await lockScreen(listener)).state).toBe("paused");
  await recipient.close();
});
