import { expect, test, type Page } from "@playwright/test";
import { giveTracksAudio, query, seedCampaign } from "./support/campaign-message";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { releaseOf, seedTracks, shot } from "./support/releases";

test.skip(
  !canReachDatabase || !!process.env.E2E_EXTERNAL_BASE_URL,
  "needs the suite's isolated database to seed messages",
);

// Fictional people and example.com addresses only (CLAUDE.md §9). The worker
// does not run here, so an approved email stays in the queue.

/** Every message of the workspace approved, as the review step leaves them. */
async function approveInDatabase(workspaceId: string): Promise<void> {
  await query(
    `update message m set subject = 'Night Drive', body = 'Hi, {{listen_link}}',
       approved_at = now(), queued_at = now(),
       state = case when cr.channel = 'email' then 'queued' else 'awaiting_manual' end::message_state
     from campaign_recipient cr
     where cr.id = m.campaign_recipient_id and m.workspace_id = $1`,
    [workspaceId],
  );
}

async function seedWaiting(workspaceId: string) {
  const campaignId = await seedCampaign(workspaceId, [
    { name: "Mara Example" },
    { name: "Theo Example", channel: "soundcloud" },
  ]);
  await query(
    `update contact set soundcloud_url = 'https://soundcloud.com/theo-example',
       soundcloud_url_normalized = 'https://soundcloud.com/theo-example'
     where workspace_id = $1 and name = 'Theo Example'`,
    [workspaceId],
  );
  await query(
    `update campaign set subject_template = 'Night Drive', body_template = 'Hi, {{listen_link}}'
     where id = $1`,
    [campaignId],
  );
  await approveInDatabase(workspaceId);
  const [track] = await query<{ id: string }>(`select id from track where workspace_id = $1`, [
    workspaceId,
  ]);
  if (!track) throw new Error("no track");
  return { campaignId, trackId: track.id };
}

/** Held with the keyboard, for people who use no mouse. */
async function holdRemove(page: Page): Promise<void> {
  const remove = page.getByRole("button", { name: "Remove", exact: true }).first();
  await remove.focus();
  await page.keyboard.down("Enter");
  await expect(page.getByRole("group", { name: /^Remove the only audio/ })).toBeVisible();
  await page.keyboard.up("Enter");
}

test("removing the last audio asks first, and nobody is sent an empty page", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await context.route("https://soundcloud.com/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "<title>Fixture</title>" }),
  );
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const { campaignId, trackId } = await seedWaiting(workspaceId);

  await page.goto(`/tracks/${trackId}`);
  await holdRemove(page);
  const question = page.getByRole("group", { name: "Remove the only audio of Night Drive?" });
  await expect(question).toContainText("2 people are still waiting for a message about this track");
  await expect(question.getByText("Remove the only audio of Night Drive?")).toBeFocused();
  await shot(page, "audio-ask-file");
  await question.getByRole("button", { name: "Keep it" }).click();
  await expect(question).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Remove", exact: true }).first()).toBeFocused();
  await page.reload();
  await expect(page.getByText("track.wav", { exact: false })).toBeVisible();

  await holdRemove(page);
  await question.getByRole("button", { name: "Remove it" }).click();
  await expect(page.getByText("Choose a file or drop it here")).toBeVisible();

  // The messages wait for their turn; the review step says what is missing.
  await page.goto(`/campaigns/${campaignId}/review`);
  await expect(page.getByText("This track has nothing to play yet")).toBeVisible();
  await expect(
    page.getByText("A message whose turn comes without the audio is not sent", { exact: false }),
  ).toBeVisible();

  await page.goto("/sent/queue");
  await page.getByRole("button", { name: "Copy & open SoundCloud" }).click();
  await expect(
    page.getByRole("listitem").filter({ hasText: "The audio is missing, so this message was not" }),
  ).toBeVisible();
  await expect(page.getByText("Nothing to send by hand right now.")).toBeVisible();
  await expect(page.getByText("All done", { exact: false })).toHaveCount(0);
  await shot(page, "audio-by-hand");
  await page.getByRole("link", { name: "Open the campaign" }).click();
  await expect(page).toHaveURL(new RegExp(`/campaigns/${campaignId}/review$`));
  const theo = page.getByRole("article", { name: "Theo Example" });
  await expect(theo).toContainText("Not sent: the audio was missing");
  await expect(theo).toContainText("Draft");
  await shot(page, "audio-review");

  // Approved again with audio, and back by clicks, which keeps the page's
  // memory: the message can be copied now.
  await giveTracksAudio(workspaceId);
  await approveInDatabase(workspaceId);
  await page.getByRole("link", { name: "Sent", exact: true }).first().click();
  await expect(page).toHaveURL(/\/sent$/);
  await page.locator('a[href^="/sent/queue"]:visible').first().click();
  await page.getByRole("button", { name: "Copy & open SoundCloud" }).click();
  await expect.poll(() => context.pages().length).toBe(2);
  // The chat took the focus of the browser.
  await context
    .pages()
    .find((tab) => tab !== page)
    ?.close();
  await expect(page.getByRole("button", { name: "Mark as sent" })).toBeFocused();
});

test("a link and a release ask the same question", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const { campaignId, trackId } = await seedWaiting(workspaceId);
  await query(`delete from track_audio where workspace_id = $1`, [workspaceId]);
  await query(
    `insert into track_asset (workspace_id, track_id, kind, purpose, url_encrypted, url_display,
       is_primary)
     values ($1, $2, 'dropbox', 'stream', 'not-read-by-this-spec', 'dropbox.com/…/night.wav', true)`,
    [workspaceId, trackId],
  );

  await page.goto(`/tracks/${trackId}`);
  const remove = page.getByRole("button", { name: "Remove dropbox.com/…/night.wav" });
  const question = page.getByRole("group", { name: "Remove the only audio of Night Drive?" });
  await remove.click();
  await expect(question).toContainText("2 people");
  await shot(page, "audio-ask-link");
  await question.getByRole("button", { name: "Keep it" }).click();
  await expect(remove).toBeFocused();
  await remove.click();
  await question.getByRole("button", { name: "Remove it" }).click();
  await expect(remove).toHaveCount(0);

  // The same campaign sends a release now, and a track without audio joins it.
  const [first, second] = await seedTracks(workspaceId, ["Slow Tide", "Low Sun"]);
  if (!first || !second) throw new Error("no tracks");
  await query(`delete from track_audio where track_id = $1`, [trackId]);
  const releaseId = await releaseOf(workspaceId, "Harbour Lights EP", [first, second]);
  await query(`update campaign set track_id = null, release_id = $2 where id = $1`, [
    campaignId,
    releaseId,
  ]);
  await page.goto(`/tracks/releases/${releaseId}`);
  await page
    .getByRole("combobox", { name: "Track to add" })
    .selectOption({ label: "Night Drive (Extended Mix)" });
  await page.getByRole("button", { name: "Add track" }).click();
  const save = page.getByRole("button", { name: "Save changes" });
  await save.click();
  const ask = page.getByRole("group", {
    name: "Save this release without the audio of Night Drive?",
  });
  await expect(ask).toContainText("2 people are still waiting for a message about this release");
  await expect(save).toBeDisabled();
  await shot(page, "audio-ask-release");
  // Without that track there is nothing to ask.
  await page.getByRole("button", { name: /^Remove Night Drive/ }).click();
  await expect(ask).toHaveCount(0);
  await page
    .getByRole("combobox", { name: "Track to add" })
    .selectOption({ label: "Night Drive (Extended Mix)" });
  await page.getByRole("button", { name: "Add track" }).click();
  // The question belongs to this list, so it comes back with it.
  await ask.getByRole("button", { name: "Save anyway" }).click();
  await expect(page.getByText("Changes saved.")).toBeVisible();
});
