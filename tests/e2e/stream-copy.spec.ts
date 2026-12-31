import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { audioLimits } from "@/server/domain/audio";
import { pulseWav } from "./support/audio";
import { query } from "./support/campaign-message";
import { seedListenLinkForTrack } from "./support/listening";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { storeStreamCopy } from "./support/stream-copy";

test.skip(
  !canReachDatabase || !!process.env.E2E_EXTERNAL_BASE_URL,
  "needs the suite's own server: the spec stores a stream copy where that server reads files",
);

/** The address the player asks for once someone presses play. */
async function playedAddress(page: Page): Promise<string> {
  const asked = page.waitForRequest((request) => /\/audio(\?|$)/.test(request.url()));
  await page.getByRole("button", { name: "Play Copy Test" }).first().click();
  const url = new URL((await asked).url());
  return `${url.pathname}${url.search}`;
}

test("a WAV streams from its lighter copy once there is one; downloads stay the WAV", async ({
  page,
  browser,
}, testInfo) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await page.goto("/tracks/new");
  await page.getByLabel("Title", { exact: true }).fill("Copy Test");
  await page.getByRole("button", { name: "Create track" }).click();
  await expect(page).toHaveURL(/\/tracks\/[0-9a-f-]{36}$/);
  const trackId = page.url().split("/").at(-1) ?? "";
  const wav = pulseWav();
  await page.locator('input[type="file"]').setInputFiles({
    name: "pulse.wav",
    mimeType: "audio/wav",
    buffer: wav,
  });
  const player = page.getByRole("region", { name: "Audio", exact: true });
  await expect(player.getByRole("slider", { name: "Position in Copy Test" })).toBeVisible();
  await expect
    .poll(async () => {
      const [row] = await query<{ count: number | null }>(
        "select jsonb_array_length(peaks) as count from track_audio where track_id = $1",
        [trackId],
      );
      return row?.count ?? null;
    })
    .toBe(audioLimits.peaks);

  // Before the copy only the artist can play it, and the page says so.
  const before = await playedAddress(page);
  expect(before).not.toContain("copy=1");
  await expect(page.getByText(/lighter .* copy/)).toHaveCount(0);
  await expect(page.getByText(/^Listeners hear an MP3 copy of this file/)).toBeVisible();
  const { token } = await seedListenLinkForTrack(workspaceId, trackId, { allowDownload: true });
  const recipient = await browser.newContext();
  const listener = await recipient.newPage();
  await listener.goto(`/l/${token}`);
  await expect(listener.getByText(/being prepared/)).toBeVisible();
  await expect(listener.locator("audio")).toHaveCount(0);
  for (const query of ["", "?copy=1"]) {
    const early = await listener.request.get(`/l/${token}/audio${query}`);
    expect(early.headers()["content-type"] ?? "").not.toContain("audio");
  }

  const copy = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x00]), Buffer.alloc(300 * 1024, 3)]);
  await storeStreamCopy(workspaceId, trackId, copy);
  // The track the artist loaded stays the same track when its copy arrives.
  await page.getByRole("link", { name: "Tracks", exact: true }).first().click();
  await expect(page).toHaveURL(/\/tracks$/);
  const row = page.getByRole("slider", { name: "Position in Copy Test" }).first();
  await expect(row).not.toHaveAttribute("aria-valuetext", /^0:00/);
  await page.goto(`/tracks/${trackId}`);
  await expect(
    page.getByText(
      "Listeners stream a lighter 0.3 MB copy, which saves data. Downloads stay the original file.",
    ),
  ).toBeVisible();
  const capture = process.env.CAPTURE_SCREENSHOTS === "1";
  if (capture) {
    await page.screenshot({ path: testInfo.outputPath("track-page.png"), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: testInfo.outputPath("track-page-phone.png"), fullPage: true });
  }

  const src = await playedAddress(page);
  expect(src).toContain("copy=1");
  // Seeking keeps working: ranges of the copy.
  const ranged = await page.request.get(src, { headers: { range: "bytes=0-9" } });
  expect(ranged.status()).toBe(206);
  expect(ranged.headers()["content-type"]).toBe("audio/mpeg");
  expect(ranged.headers()["content-range"]).toBe(`bytes 0-9/${copy.length}`);
  // A player from before the copy keeps getting the WAV it started on.
  const older = await page.request.get(before, { headers: { range: "bytes=0-3" } });
  expect((await older.body()).toString()).toBe("RIFF");

  // The recipient streams the copy and nothing else; the download is the original WAV.
  await listener.goto(`/l/${token}`);
  await expect(listener.getByRole("slider", { name: "Position in Copy Test" })).toBeVisible();
  if (capture) {
    await listener.screenshot({ path: testInfo.outputPath("listening-page.png"), fullPage: true });
  }
  // An uploaded file's start loads with the page, before anyone presses play.
  const listenSrc = (await listener.locator("audio").getAttribute("src")) ?? "";
  expect(listenSrc).toBe(`/l/${token}/audio?copy=1`);
  const streamed = await listener.request.get(listenSrc, { headers: { range: "bytes=0-3" } });
  expect(streamed.status()).toBe(206);
  expect(streamed.headers()["content-type"]).toBe("audio/mpeg");
  expect((await listener.request.get(`/l/${token}/audio`)).status()).toBe(404);
  const [file] = await Promise.all([
    listener.waitForEvent("download"),
    listener.getByRole("link", { name: "Download" }).click(),
  ]);
  expect(file.suggestedFilename()).toMatch(/\.wav$/);
  expect((await readFile(await file.path())).subarray(0, 4).toString()).toBe("RIFF");
  await recipient.close();
});
