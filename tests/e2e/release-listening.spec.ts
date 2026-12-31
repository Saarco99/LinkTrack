import { expect, test, type Page } from "@playwright/test";
import { pulseWav } from "./support/audio";
import { query } from "./support/campaign-message";
import { seedListenLinkForRelease } from "./support/listening";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { storeStreamCopy } from "./support/stream-copy";
import { releaseOf, shot } from "./support/releases";

test.skip(
  !canReachDatabase || !!process.env.E2E_EXTERNAL_BASE_URL,
  "needs the suite's isolated database and app to upload audio",
);

/** An upload with the copy that listeners hear. */
async function uploadTrack(
  page: Page,
  workspaceId: string,
  title: string,
  seconds: number,
): Promise<string> {
  await page.goto("/tracks/new");
  await page.getByLabel("Title", { exact: true }).fill(title);
  await page.getByRole("button", { name: "Create track" }).click();
  await expect(page).toHaveURL(/\/tracks\/[0-9a-f-]{36}$/);
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: "master.wav", mimeType: "audio/wav", buffer: pulseWav(seconds) });
  await expect(page.getByRole("slider", { name: `Position in ${title}` })).toBeVisible();
  const trackId = page.url().split("/").at(-1) ?? "";
  await storeStreamCopy(workspaceId, trackId, pulseWav(seconds));
  return trackId;
}

const setBestMoment = (trackId: string, seconds: number) =>
  query("update track set highlight_seconds = $2 where id = $1", [trackId, seconds]);

/** Each track's plays and answer on the link, in the release's order. */
const perTrack = (linkId: string, releaseId: string) =>
  query<{ title: string; plays: number; depth: number; will_play: string | null }>(
    `select t.title, coalesce(lt.plays, 0) as plays,
       coalesce(lt.max_depth_percent, 0) as depth, lt.will_play
     from release_track rt
     join track t on t.id = rt.track_id
     left join listen_link_track lt on lt.track_id = rt.track_id and lt.listen_link_id = $1
     where rt.release_id = $2 order by rt.position`,
    [linkId, releaseId],
  );

test("a recipient hears a release track by track behind one link", async ({ page, browser }) => {
  // Three uploads, a whole first track and the more than 5 seconds a play needs.
  test.setTimeout(60_000);
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const trackIds = [
    await uploadTrack(page, workspaceId, "Night Drive", 6),
    await uploadTrack(page, workspaceId, "Slow Tide", 20),
    await uploadTrack(page, workspaceId, "Glass Harbour", 20),
  ];
  // The first file ends before its best moment, the second one does not.
  await setBestMoment(trackIds[0] ?? "", 130);
  await setBestMoment(trackIds[1] ?? "", 10);
  const releaseId = await releaseOf(workspaceId, "Harbour Lights EP", trackIds);
  const { token, linkId } = await seedListenLinkForRelease(workspaceId, releaseId);

  const context = await browser.newContext();
  const listener = await context.newPage();
  try {
    await listener.goto(`/l/${token}`);
    await expect(
      listener.getByRole("heading", { level: 1, name: "Harbour Lights EP" }),
    ).toBeVisible();
    await expect(listener.getByText("this release was sent to you personally.")).toBeVisible();
    await expect(listener.getByText("3 tracks", { exact: true })).toBeVisible();
    const list = listener.getByRole("list", { name: "Tracks on this release" });
    const rows = list.getByRole("listitem");
    await expect(rows).toHaveCount(3);
    await expect(listener.getByRole("link", { name: /^Download/ })).toHaveCount(0);
    await shot(listener, "08-listening-page");

    await expect(listener.getByRole("slider", { name: "Position in Night Drive" })).toBeVisible();
    const bestMoment = listener.getByRole("button", { name: /best moment/ });
    await expect(bestMoment).toHaveCount(0);

    // The first track plays to its end, and the second starts by itself.
    await list.getByRole("button", { name: "Start Night Drive" }).click();
    await expect(list.getByRole("button", { name: "Stop Night Drive" })).toBeVisible();
    await expect(list.getByRole("button", { name: "Stop Slow Tide" })).toBeVisible({
      timeout: 15_000,
    });
    await expect(listener.getByRole("slider", { name: "Position in Slow Tide" })).toBeVisible();
    await expect(bestMoment).toHaveText("Jump to the best moment (0:10)");
    await expect
      .poll(async () =>
        Number(
          await listener
            .getByRole("slider", { name: "Position in Slow Tide" })
            .getAttribute("aria-valuenow"),
        ),
      )
      .toBeGreaterThan(0);

    // An answer per track, while the music goes on.
    await rows.nth(1).getByRole("button", { name: "I'll play it" }).click();
    await expect(rows.nth(1).getByRole("button", { name: "I'll play it" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(rows.nth(0).getByRole("button", { name: "I'll play it" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    // One rating and comment for all of it, with a favourite. The player keeps playing.
    await listener.locator('label[for="rating-5"]').click();
    await listener.getByLabel("Comment").fill("Opening my set with the second one.");
    await listener.getByLabel("Your favourite track").selectOption({ label: "Slow Tide" });
    await listener.getByRole("button", { name: "Send feedback" }).click();
    await expect(listener.getByText("Thank you. Your feedback was saved.")).toBeVisible();
    await expect(listener.getByLabel("Your favourite track")).toHaveValue(trackIds[1] ?? "");
    await expect(list.getByRole("button", { name: "Stop Slow Tide" })).toBeVisible();
    await shot(listener, "09-listening-page-playing");
    // A play needs more than 5 seconds of listening on the track.
    await expect
      .poll(
        async () =>
          Number(
            await listener
              .getByRole("slider", { name: "Position in Slow Tide" })
              .getAttribute("aria-valuenow"),
          ),
        { timeout: 10_000 },
      )
      .toBeGreaterThanOrEqual(7);
    await list.getByRole("button", { name: "Stop Slow Tide" }).click();
    await expect(list.getByRole("button", { name: "Start Slow Tide" })).toBeVisible();

    await expect
      .poll(() => perTrack(linkId, releaseId), { timeout: 15_000 })
      .toEqual([
        { title: "Night Drive", plays: 1, depth: 100, will_play: null },
        { title: "Slow Tide", plays: 1, depth: expect.any(Number), will_play: "yes" },
        { title: "Glass Harbour", plays: 0, depth: 0, will_play: null },
      ]);
    expect(await query("select sessions, plays from listen_link where id = $1", [linkId])).toEqual([
      { sessions: 1, plays: 1 },
    ]);
    expect(
      await query("select rating, favorite_track_id from feedback where listen_link_id = $1", [
        linkId,
      ]),
    ).toEqual([{ rating: 5, favorite_track_id: trackIds[1] }]);

    // Another track's address on this link answers like a closed link.
    const stranger = await uploadTrack(page, workspaceId, "Not On It", 6);
    const status = async (track: string) =>
      (await listener.request.get(`/l/${token}/audio?track=${track}&copy=1`)).status();
    expect(await status(trackIds[2] ?? "")).toBe(200);
    expect(await status(stranger)).toBe(404);
  } finally {
    await context.close();
  }
});

test("a release fits on a phone", async ({ page, browser }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const trackIds = [
    await uploadTrack(page, workspaceId, "Night Drive", 6),
    await uploadTrack(page, workspaceId, "A Very Long Title For A Song About The Sea", 6),
  ];
  const releaseId = await releaseOf(workspaceId, "Harbour Lights EP", trackIds);
  const { token } = await seedListenLinkForRelease(workspaceId, releaseId, {
    allowDownload: true,
  });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const phone = await context.newPage();
  try {
    await phone.goto(`/l/${token}`);
    await expect(phone.getByRole("link", { name: "Download Night Drive" })).toBeVisible();
    const overflow = await phone.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
    await shot(phone, "10-listening-page-phone");
  } finally {
    await context.close();
  }
});
