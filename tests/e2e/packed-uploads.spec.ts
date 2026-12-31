import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { aiffFrom, flacFrom } from "@tests/marks/generated-formats";
import { noiseWav } from "@tests/marks/generated-sound";
import { audioLimits } from "@/server/domain/audio";
import { generateListenToken } from "@/server/crypto/tokens";
import { pulseWav } from "./support/audio";
import { query } from "./support/campaign-message";
import { seedListenLinkForRelease, seedListenLinkForTrack } from "./support/listening";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { releaseOf, shot } from "./support/releases";
import { storeStreamCopy } from "./support/stream-copy";

test.skip(
  !canReachDatabase || !!process.env.E2E_EXTERNAL_BASE_URL,
  "needs the suite's own server: the spec stores a stream copy where that server reads files",
);

const PREPARING = /This track is being prepared for listening\./;

async function newTrack(page: Page, title: string): Promise<string> {
  await page.goto("/tracks/new");
  await page.getByLabel("Title", { exact: true }).fill(title);
  await page.getByRole("button", { name: "Create track" }).click();
  await expect(page).toHaveURL(/\/tracks\/[0-9a-f-]{36}$/);
  return page.url().split("/").at(-1) ?? "";
}

const choose = (page: Page, name: string, buffer: Buffer) =>
  page.locator('input[type="file"]').setInputFiles({ name, mimeType: "", buffer });

const storedPeaks = async (trackId: string) => {
  const [row] = await query<{ count: number | null }>(
    "select jsonb_array_length(peaks) as count from track_audio where track_id = $1",
    [trackId],
  );
  return row?.count ?? null;
};

test("a FLAC plays at once for its artist, shows its waveform, and is downloaded as a marked WAV", async ({
  page,
  browser,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const trackId = await newTrack(page, "Glass Harbour");

  // Error state first: half a file, with a name that says it is fine.
  const flac = flacFrom(noiseWav(8, { bits: 24, sampleRate: 96_000 }));
  await choose(page, "harbour.flac", flac.subarray(0, flac.length / 2));
  await expect(page.getByText(/This file is damaged or not complete\./)).toBeVisible();
  await shot(page, "damaged-desktop");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, "damaged-phone");
  await page.setViewportSize({ width: 1280, height: 800 });

  await choose(page, "harbour.flac", flac);
  const player = page.getByRole("region", { name: "Audio", exact: true });
  const slider = player.getByRole("slider", { name: "Position in Glass Harbour" });
  await expect(slider).toHaveAttribute("aria-valuetext", "0:00 of 0:08");
  await expect.poll(() => storedPeaks(trackId)).toBe(audioLimits.peaks);
  await player.getByRole("button", { name: "Play Glass Harbour" }).click();
  await expect(slider).not.toHaveAttribute("aria-valuetext", "0:00 of 0:08");
  await player.getByRole("button", { name: "Pause Glass Harbour" }).click();
  await expect(page.getByText(/People who download this track get a WAV/)).toBeVisible();
  await shot(page, "flac-track");

  // Listeners hear its copy only; browsers tell sound by its content, so a WAV serves as one.
  await storeStreamCopy(workspaceId, trackId, pulseWav());
  const { token } = await seedListenLinkForTrack(workspaceId, trackId, { allowDownload: true });
  const recipient = await browser.newContext();
  const listener = await recipient.newPage();
  await listener.goto(`/l/${token}`);
  const heard = listener.getByRole("slider", { name: "Position in Glass Harbour" });
  await listener.getByRole("button", { name: "Play Glass Harbour" }).click();
  await expect(heard).not.toHaveAttribute("aria-valuetext", "0:00 of 0:08");
  await expect(listener.getByText(/You get a WAV file\./)).toBeVisible();
  const [file] = await Promise.all([
    listener.waitForEvent("download"),
    listener.getByRole("link", { name: "Download" }).click(),
  ]);
  expect(file.suggestedFilename()).toMatch(/\.wav$/);
  expect((await readFile(await file.path())).subarray(0, 4).toString()).toBe("RIFF");
  await recipient.close();
});

test("an AIFF is being prepared until its copy is there, then every page plays it", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const trackId = await newTrack(page, "Copper Rain");
  const sound = pulseWav();

  await choose(page, "rain.aif", aiffFrom(sound, { compression: "ima4" }));
  await expect(page.getByText(/an AIFF must be uncompressed/)).toBeVisible();

  // Renamed on purpose: the content decides.
  await choose(page, "rain.wav", aiffFrom(sound));
  await expect(page.getByText(/LinkTrack is preparing this file for listening\./)).toBeVisible();
  await expect.poll(() => storedPeaks(trackId)).toBe(audioLimits.peaks);
  await expect(page.getByRole("slider")).toHaveCount(0);
  await shot(page, "aiff-preparing");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, "aiff-preparing-phone");
  await page.setViewportSize({ width: 1280, height: 800 });
  expect((await page.request.get(`/api/tracks/${trackId}/audio?copy=1`)).status()).toBe(404);

  const link = await seedListenLinkForTrack(workspaceId, trackId, { allowDownload: true });
  const release = await seedListenLinkForRelease(
    workspaceId,
    await releaseOf(workspaceId, "Rain EP", [trackId]),
  );
  const catalog = generateListenToken();
  const [row] = await query<{ contact_id: string }>(
    "select contact_id from listen_link join campaign_recipient on campaign_recipient.id = campaign_recipient_id where listen_link.id = $1",
    [link.linkId],
  );
  await query(
    `insert into catalog (workspace_id, in_emails, audience) values ($1, true, 'everyone')`,
    [workspaceId],
  );
  await query(
    `insert into catalog_track (workspace_id, track_id, position, download) values ($1, $2, 1, 'off')`,
    [workspaceId, trackId],
  );
  await query(
    `insert into catalog_link (workspace_id, contact_id, token_hash, token_encrypted)
     values ($1, $2, $3, 'not-read-by-the-page')`,
    [workspaceId, row?.contact_id, catalog.hash],
  );

  const recipient = await browser.newContext();
  const paths = [`/l/${link.token}`, `/l/${release.token}`, `/c/${catalog.token}`];
  const pages = await Promise.all(
    paths.map(async (path) => {
      const opened = await recipient.newPage();
      await opened.goto(path);
      return opened;
    }),
  );
  for (const [index, opened] of pages.entries()) {
    await expect(opened.getByText(PREPARING)).toBeVisible();
    await expect(opened.getByRole("button", { name: "Play Copper Rain" })).toHaveCount(0);
    await shot(opened, `aiff-preparing-page-${index}`);
  }
  expect((await pages[0]!.request.get(`${paths[0]}/audio`)).status()).toBe(404);
  // What someone types meanwhile stays when the page brings the player.
  await pages[0]!.getByLabel("Comment").fill("Waiting for this one.");

  // Browsers tell sound by its content, so a WAV serves as the copy here.
  await storeStreamCopy(workspaceId, trackId, sound);
  for (const [index, opened] of pages.entries()) {
    await opened.bringToFront();
    await expect(opened.getByRole("button", { name: "Play Copper Rain" }).first()).toBeVisible({
      timeout: 25_000,
    });
    await expect(opened.getByText(PREPARING)).toHaveCount(0);
    await shot(opened, `aiff-ready-page-${index}`);
  }
  await expect(pages[0]!.getByLabel("Comment")).toHaveValue("Waiting for this one.");
  const [file] = await Promise.all([
    pages[0]!.waitForEvent("download"),
    pages[0]!.getByRole("link", { name: "Download" }).click(),
  ]);
  expect(file.suggestedFilename()).toMatch(/\.wav$/);

  await page.bringToFront();
  await expect(page.getByRole("slider", { name: "Position in Copper Rain" })).toBeVisible({
    timeout: 25_000,
  });
  await recipient.close();
});

test("when no copy can be made, the artist reads what to do and nobody gets a dead player", async ({
  page,
  browser,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const trackId = await newTrack(page, "Salt Road");
  await choose(page, "road.aiff", aiffFrom(pulseWav()));
  await expect(page.getByText(/LinkTrack is preparing this file for listening\./)).toBeVisible();
  await query("update track_audio set stream_failed_at = now() where track_id = $1", [trackId]);
  await page.reload();
  await expect(page.getByText(/could not prepare this file for listening/)).toBeVisible();
  await shot(page, "aiff-failed");
  await page.goto("/tracks");
  await expect(page.getByText(/This file can’t be played\./)).toBeVisible();

  const { token } = await seedListenLinkForTrack(workspaceId, trackId);
  const recipient = await browser.newContext();
  const listener = await recipient.newPage();
  await listener.goto(`/l/${token}`);
  await expect(listener.getByText(/The audio is not available right now\./)).toBeVisible();
  await expect(listener.getByRole("button", { name: /^Play/ })).toHaveCount(0);

  // With a Dropbox link on the track, listeners hear that; the artist still reads the state.
  await page.goto(`/tracks/${trackId}`);
  await page
    .getByLabel("Link", { exact: true })
    .fill("https://www.dropbox.com/scl/fi/abc123/salt-road.mp3?rlkey=example-rlkey&dl=0");
  await page.getByRole("button", { name: "Add link" }).click();
  const instead = "Listeners hear the SoundCloud or Dropbox link you added to this track instead.";
  await expect(page.getByText(instead)).toBeVisible();
  await expect(page.getByText(/could not prepare this file for listening/)).toBeVisible();
  await expect(page.getByText(/Until then, listeners hear/)).toHaveCount(0);
  await shot(page, "aiff-failed-with-link");
  await listener.reload();
  await expect(listener.getByRole("button", { name: "Play Salt Road" })).toBeVisible();
  await recipient.close();

  // While a copy is still being made, the link is there only until then.
  await query("update track_audio set stream_failed_at = null where track_id = $1", [trackId]);
  await page.reload();
  await expect(page.getByText(/Until then, listeners hear/)).toBeVisible();
  await expect(page.getByText(instead)).toHaveCount(0);
});
