import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import { E2E_DATABASE_URL } from "./config";
import { pulseWav } from "./support/audio";
import { seedListenLinkForTrack } from "./support/listening";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { storeStreamCopy } from "./support/stream-copy";

test.skip(
  !canReachDatabase || !!process.env.E2E_EXTERNAL_BASE_URL,
  "needs the suite's isolated database and app to upload audio",
);

test("a track heard to its very end is saved in full, with its length", async ({
  page,
  browser,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await page.goto("/tracks/new");
  await page.getByLabel("Title", { exact: true }).fill("Whole Echo");
  await page.getByRole("button", { name: "Create track" }).click();
  await expect(page).toHaveURL(/\/tracks\/[0-9a-f-]{36}$/);
  const trackId = page.url().split("/").at(-1) ?? "";
  // 7062.5 ms: like most real files, no whole number of milliseconds.
  await page.locator('input[type="file"]').setInputFiles({
    name: "whole-echo.wav",
    mimeType: "audio/wav",
    buffer: pulseWav(7.0625),
  });
  await expect(page.getByRole("slider", { name: "Position in Whole Echo" })).toHaveAttribute(
    "aria-valuetext",
    "0:00 of 0:07",
  );

  await storeStreamCopy(workspaceId, trackId, pulseWav(7.0625));
  const { token, linkId } = await seedListenLinkForTrack(workspaceId, trackId);
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  const visitorContext = await browser.newContext();
  try {
    const visitor = await visitorContext.newPage();
    await visitor.goto(`/l/${token}`);
    const play = visitor.getByRole("button", { name: /^Play Whole Echo/ });
    await play.click();
    await expect(visitor.getByRole("button", { name: /^Pause Whole Echo/ })).toBeVisible();
    await expect(play).toBeVisible({ timeout: 15_000 });

    const saved = async () => {
      const { rows } = await pool.query<{
        heard: [number, number, number][] | null;
        lengthMs: number | null;
        fileMs: number;
        completed: boolean;
      }>(
        `select s.heard, s.heard_length_ms as "lengthMs", a.duration_ms as "fileMs",
           l.completed_at is not null as completed
         from listen_session s
         join listen_link l on l.id = s.listen_link_id
         join track_audio a on a.track_id = $2
         where s.listen_link_id = $1`,
        [linkId, trackId],
      );
      return rows[0];
    };
    // The page reports every 10 seconds. Leaving would send it at once, but
    // the headless browser then gives its own name, which counts as a bot.
    await expect
      .poll(async () => (await saved())?.heard, { timeout: 20_000 })
      .toEqual([[0, 7063, 1]]);
    const visit = await saved();
    expect(visit?.completed).toBe(true);
    expect(visit?.lengthMs).toBe(visit?.fileMs);
  } finally {
    await visitorContext.close();
    await pool.end();
  }
});
