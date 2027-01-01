import { expect, test, type Page } from "@playwright/test";
import { seedListenLinkForTrack } from "./support/listening";
import { queryMail } from "./support/mail-database";
import { signInAsNewMember } from "./support/member";

// Runs against the second instance (playwright.config.ts), where the pool is open to everybody.

const SMALL_PHONE = { width: 320, height: 640 };
const second = { secondInstance: true } as const;
const LINE = "Hear more new music. Free.";
const line = (page: Page) => page.getByRole("link", { name: LINE });
const feedback = (page: Page) => page.getByRole("region", { name: "Your feedback" });

async function newArtist(page: Page) {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true, ...second });
  await queryMail("insert into artist_profile (workspace_id, display_name) values ($1, $2)", [
    workspaceId,
    "Nova Lights",
  ]);
  const [track] = await queryMail<{ id: string }>(
    `with t as (insert into track (workspace_id, title) values ($1, 'Night Drive') returning id)
     insert into track_audio
       (workspace_id, track_id, storage_key, original_name, content_type, size_bytes, duration_ms)
     select $1, id, $1 || '/' || gen_random_uuid() || '.mp3', 'a.mp3', 'audio/mpeg', 1000, 390000
     from t returning track_id as id`,
    [workspaceId],
  );
  if (!track) throw new Error("could not create the track");
  const link = () => seedListenLinkForTrack(workspaceId, track.id, {}, second);
  return { workspaceId, trackId: track.id, link };
}

test("one line leads to the pool, only after an answer, until the artist turns it off", async ({
  page: artist,
  browser,
}) => {
  const { workspaceId, trackId, link } = await newArtist(artist);
  const [forFeedback, forButton] = [await link(), await link()];
  const context = await browser.newContext({ viewport: SMALL_PHONE });
  const page = await context.newPage();

  // Words in the form.
  await page.goto(`/l/${forFeedback.token}`);
  await expect(page.getByRole("button", { name: "Send feedback" })).toBeVisible();
  await expect(line(page)).toHaveCount(0);
  await feedback(page).getByText("4", { exact: true }).click();
  await page.getByRole("button", { name: "Send feedback" }).click();
  await expect(page.getByText("Thank you. Your feedback was saved.")).toBeVisible();
  await expect(line(page)).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
  await feedback(page).screenshot({ path: test.info().outputPath("line-phone.png") });

  // Nothing about the person, the artist or the link goes along.
  await expect(line(page)).toHaveAttribute("href", "/sign-up/listener");
  const opened = context.waitForEvent("page");
  await line(page).click();
  const signUp = await opened;
  await expect(signUp.getByRole("heading", { name: "Create a listener account" })).toBeVisible();
  expect(new URL(signUp.url()).search).toBe("");
  expect(await signUp.evaluate(() => document.referrer)).toBe("");
  await expect(signUp.getByLabel("Your name")).toHaveValue("");
  await expect(signUp.getByLabel("Email")).toHaveValue("");
  await signUp.close();

  // One press under the player is an answer too.
  await page.goto(`/l/${forButton.token}`);
  await expect(page.getByRole("button", { name: "Send feedback" })).toBeVisible();
  await expect(line(page)).toHaveCount(0);
  await page.getByRole("button", { name: "I'll play it" }).click();
  await expect(line(page)).toBeVisible();

  // The artist sees the page as a preview, without the line.
  await artist.goto(`/l/${forFeedback.token}`);
  await expect(artist.getByText("You are signed in as the artist")).toBeVisible();
  await expect(line(artist)).toHaveCount(0);

  await artist.goto("/settings/look");
  const setting = artist.getByRole("region", { name: "After an answer" });
  await expect(setting.getByText("The line shows on your listening pages.")).toBeVisible();
  await setting.screenshot({ path: test.info().outputPath("setting.png") });
  await setting.getByRole("button", { name: "Turn it off" }).click();
  await expect(setting.getByText("The line is off.")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Send feedback" })).toBeVisible();
  await expect(line(page)).toHaveCount(0);

  await setting.getByRole("button", { name: "Show the line" }).click();
  await expect(setting.getByText("The line shows on your listening pages.")).toBeVisible();
  await page.reload();
  await expect(line(page)).toBeVisible();

  // Once the track is out, its page is another one, with the stores on it.
  await queryMail(
    `insert into track_release_link (workspace_id, track_id, position, url)
     values ($1, $2, 1, 'https://www.beatport.com/track/1/1')`,
    [workspaceId, trackId],
  );
  const release = (released: boolean) =>
    queryMail(
      released
        ? `update track set status = 'released', release_date = current_date,
             release_day_set_at = now(), released_at = now() where id = $1`
        : `update track set status = 'unreleased', release_date = null,
             release_day_set_at = null, released_at = null where id = $1`,
      [trackId],
    );
  await release(true);
  await page.reload();
  await expect(page.getByRole("button", { name: "Send feedback" })).toHaveCount(0);
  await expect(page.getByText("Night Drive").first()).toBeVisible();
  await expect(line(page)).toHaveCount(0);
  await release(false);
  await page.reload();
  await expect(line(page)).toBeVisible();

  // Somebody who asked not to be contacted is not invited to anything.
  await page.getByRole("link", { name: "Do not contact me again" }).click();
  await page.getByRole("button", { name: "Stop messages" }).click();
  await page.getByRole("link", { name: "Back to the page" }).click();
  await expect(page.getByText(/^You asked (?:this artist )?not to /)).toBeVisible();
  await expect(line(page)).toHaveCount(0);
  await context.close();
});
