import { expect, test, type Locator } from "@playwright/test";
import { Pool } from "pg";
import { audioLimits } from "@/server/domain/audio";
import { E2E_DATABASE_URL } from "./config";
import { pulseWav } from "./support/audio";
import { readListenLink, seedListenLinkForTrack } from "./support/listening";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { storeStreamCopy } from "./support/stream-copy";
import { pickMoment } from "./support/wheel";

test.skip(
  !canReachDatabase || !!process.env.E2E_EXTERNAL_BASE_URL,
  "needs the suite's own server: the spec seeds links for files that server stored",
);

async function storedPeaks(trackId: string): Promise<number | null> {
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    const { rows } = await pool.query<{ peaks: number[] | null }>(
      "select peaks from track_audio where track_id = $1",
      [trackId],
    );
    return rows[0]?.peaks?.length ?? null;
  } finally {
    await pool.end();
  }
}

async function renderedWaveformHeightCount(canvas: Locator): Promise<number> {
  return canvas.evaluate((element) => {
    if (!(element instanceof HTMLCanvasElement)) return 0;
    const context = element.getContext("2d");
    if (!context) return 0;
    const { data, width, height } = context.getImageData(0, 0, element.width, element.height);
    const columnHeights = new Set<number>();
    for (let x = 0; x < width; x += 1) {
      let filled = 0;
      for (let y = 0; y < height; y += 1) {
        if ((data[(y * width + x) * 4 + 3] ?? 0) > 0) filled += 1;
      }
      if (filled > 0) columnHeights.add(filled);
    }
    return columnHeights.size;
  });
}

test("an artist uploads a WAV that plays on the track page and the listening page", async ({
  page,
  browser,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await page.goto("/tracks/new");
  await page.getByLabel("Title", { exact: true }).fill("Pulse Test");
  // Later than the end of the file uploaded below.
  await pickMoment(page, "2:10");
  await page.getByRole("button", { name: "Create track" }).click();
  await expect(page).toHaveURL(/\/tracks\/[0-9a-f-]{36}$/);
  const trackId = page.url().split("/").at(-1) ?? "";

  // Error state: a file that only pretends to be an MP3 is refused by its bytes.
  const fileInput = page.locator('input[type="file"]');
  await fileInput.setInputFiles({
    name: "notes.mp3",
    mimeType: "audio/mpeg",
    buffer: Buffer.from("%PDF-1.7 this is not audio"),
  });
  await expect(page.getByText("This file is not a WAV, MP3, FLAC or AIFF.")).toBeVisible();

  await fileInput.setInputFiles({ name: "pulse.wav", mimeType: "audio/wav", buffer: pulseWav() });
  const inlinePlayer = page.getByRole("region", { name: "Audio", exact: true });
  const slider = inlinePlayer.getByRole("slider", { name: "Position in Pulse Test" });
  await expect(slider).toBeVisible();
  const waveform = inlinePlayer.locator("canvas");
  expect(await renderedWaveformHeightCount(waveform)).toBeGreaterThan(4);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => waveform.evaluate((canvas) => canvas.clientWidth)).toBeLessThan(390);
  // The test tone repeats every half second. At a width where each pulse spans
  // a whole number of columns, all pulses draw alike, so only a few heights
  // remain; a solid block or a flat line would have one.
  await expect.poll(() => renderedWaveformHeightCount(waveform)).toBeGreaterThan(2);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.getByText("pulse.wav · 0.1 MB")).toBeVisible();
  // The browser decoded the file and saved its waveform with the upload.
  await expect.poll(() => storedPeaks(trackId)).toBe(audioLimits.peaks);
  await expect(slider).toHaveAttribute("aria-valuetext", "0:00 of 0:08");

  await inlinePlayer.getByRole("button", { name: "Play Pulse Test" }).click();
  await expect(inlinePlayer.getByRole("button", { name: "Pause Pulse Test" })).toBeVisible();
  await expect(slider).not.toHaveAttribute("aria-valuetext", "0:00 of 0:08", { timeout: 5000 });
  await inlinePlayer.getByRole("button", { name: "Pause Pulse Test" }).click();

  // Seeking streams only the bytes asked for.
  const ranged = await page.request.get(`/api/tracks/${trackId}/audio`, {
    headers: { range: "bytes=0-11" },
  });
  expect(ranged.status()).toBe(206);
  expect(ranged.headers()["content-range"]).toBe(`bytes 0-11/${pulseWav().length}`);
  expect((await ranged.body()).subarray(0, 4).toString()).toBe("RIFF");
  // Uploads come only from the app's own pages (no Origin here: refused).
  const forged = await page.request.put(`/api/tracks/${trackId}/audio`, { data: pulseWav(1) });
  expect(forged.status()).toBe(403);

  await page.goto("/tracks");
  await expect(
    page.getByRole("listitem").filter({ hasText: "Pulse Test" }).getByRole("slider"),
  ).toBeVisible();

  // The recipient hears the copy in the same player, and the play counts.
  await storeStreamCopy(workspaceId, trackId, pulseWav());
  const { token, linkId } = await seedListenLinkForTrack(workspaceId, trackId);
  const recipient = await browser.newContext();
  const listener = await recipient.newPage();
  await listener.goto(`/l/${token}`);
  await expect(listener.getByRole("slider", { name: "Position in Pulse Test" })).toBeVisible();
  await expect(listener.locator("iframe")).toHaveCount(0);
  await expect(listener.getByRole("button", { name: /best moment/ })).toHaveCount(0);
  await listener.getByRole("button", { name: "Play Pulse Test" }).click();
  await expect(listener.getByRole("button", { name: "Pause Pulse Test" })).toBeVisible();
  // A play needs more than 5 seconds of listening.
  await listener.waitForTimeout(6500);
  await listener.close();
  await expect.poll(async () => (await readListenLink(linkId)).link?.plays).toBe(1);
  await recipient.close();

  // Removing the file leaves the track without a player.
  await page.goto(`/tracks/${trackId}`);
  const remove = page.getByRole("button", { name: "Remove", exact: true }).first();
  await remove.click();
  await expect(
    page.getByRole("status").filter({ hasText: "Hold the Remove button" }),
  ).toBeVisible();
  // Held with the keyboard, for people who use no mouse.
  await remove.focus();
  await page.keyboard.down("Enter");
  await expect(page.getByText("Choose a file or drop it here")).toBeVisible();
  await page.keyboard.up("Enter");
  await expect(page.getByText("Choose a file or drop it here")).toBeVisible();
  const gone = await page.request.get(`/api/tracks/${trackId}/audio`);
  expect(gone.status()).toBe(404);
});
