import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import { E2E_DATABASE_URL } from "./config";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { seedSentCampaign } from "./support/replies";
import { giveTracksAudio } from "./support/campaign-message";

test.skip(
  !canReachDatabase || !!process.env.E2E_EXTERNAL_BASE_URL,
  "needs the suite's isolated database to seed a sent campaign",
);

async function query<T extends object>(sql: string, values: unknown[]): Promise<T[]> {
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    return (await pool.query<T>(sql, values)).rows;
  } finally {
    await pool.end();
  }
}

test("copy a campaign: two confirmations, then a draft copy to review", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const { campaignId } = await seedSentCampaign(workspaceId);
  await giveTracksAudio(workspaceId);
  // Ines asked not to be contacted after the first run.
  await query(
    `update contact set do_not_contact = true where workspace_id = $1 and name = 'Ines Example'`,
    [workspaceId],
  );
  const campaignCount = async () =>
    (
      await query<{ total: string }>(
        "select count(*) as total from campaign where workspace_id = $1",
        [workspaceId],
      )
    )[0]?.total;

  await page.goto(`/campaigns/${campaignId}/review`);
  const copy = page.getByRole("button", { name: "Use again", exact: true });
  const dialog = page.getByRole("alertdialog");

  // Step one says what happens; Escape closes it and nothing is made.
  await copy.click();
  await expect(dialog.getByRole("heading", { name: "Use this campaign again?" })).toBeVisible();
  // The same track and the same people, unless the artist picks otherwise.
  await expect(dialog.getByRole("combobox", { name: "Track" })).toHaveValue(/.+/);
  await expect(
    dialog.getByRole("radio", { name: "The same people again (1 person)" }),
  ).toBeChecked();
  await expect(dialog).toContainText("1 person on it already got this track.");
  await expect(dialog).toContainText("1 person is left out: marked do not contact.");
  await expect(dialog).toContainText("Nothing is sent now.");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  expect(await campaignCount()).toBe("1");

  // The keyboard works too, and focus stays inside the dialog.
  await copy.focus();
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("combobox", { name: "Track" })).toBeVisible();
  // The loading text gave way to the choices; focus moved along with it.
  await expect(dialog.getByRole("heading", { name: "Use this campaign again?" })).toBeFocused();
  for (let press = 0; press < 4; press += 1) {
    await page.keyboard.press("Tab");
    expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  }

  // Step two is a separate confirmation; Cancel there makes nothing either.
  await dialog.getByRole("button", { name: "Continue" }).click();
  await expect(dialog.getByRole("heading", { name: "Are you sure?" })).toBeFocused();
  await expect(dialog).toContainText("for 1 person?");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  expect(await campaignCount()).toBe("1");

  // Both confirmations: a draft copy opens on its review step.
  await copy.click();
  await dialog.getByRole("button", { name: "Continue" }).click();
  await dialog.getByRole("button", { name: "Yes, make the copy" }).click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}\/review\?again=1&doNotContact=1$/);
  expect(page.url()).not.toContain(campaignId);
  await expect(page.getByRole("heading", { name: "Night Drive promo (copy)" })).toBeVisible();
  const notice = page.getByRole("status").filter({ hasText: "This is a new copy." });
  await expect(notice).toContainText("Nothing has been sent.");
  await expect(notice).toContainText("1 person is left out: marked do not contact.");

  const mara = page.getByRole("article", { name: "Mara Example" });
  await expect(mara).toContainText("Draft");
  await expect(mara).toContainText("Already got this track by Email on");
  await expect(page.getByRole("article", { name: "Ines Example" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Approve and send 1 message" })).toBeVisible();

  const states = await query<{ state: string; tokens: string }>(
    `select m.state, (select count(*) from listen_link_token t
       join listen_link l on l.id = t.listen_link_id
       where l.campaign_recipient_id = cr.id) as tokens
     from message m join campaign_recipient cr on cr.id = m.campaign_recipient_id
     join campaign c on c.id = cr.campaign_id
     where c.workspace_id = $1 and c.id <> $2`,
    [workspaceId, campaignId],
  );
  expect(states).toEqual([{ state: "draft", tokens: "0" }]);
});

test("copy from the list onto another track, picking people anew", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const { campaignId } = await seedSentCampaign(workspaceId);
  const [other] = await query<{ id: string }>(
    `insert into track (workspace_id, title) values ($1, 'Morning Fog') returning id`,
    [workspaceId],
  );
  await giveTracksAudio(workspaceId);

  await page.goto("/campaigns");
  await page.getByRole("button", { name: "Use again: “Night Drive promo”" }).first().click();
  const dialog = page.getByRole("alertdialog");
  await dialog.getByRole("combobox", { name: "Track" }).selectOption({ label: "Morning Fog" });
  await expect(dialog).toContainText("On another track, everyone gets your shared message.");
  // Nobody got Morning Fog yet, so there is no "already got this track" warning.
  await expect(dialog).not.toContainText("already got this track");
  await dialog.getByRole("radio", { name: "Pick other people" }).check();
  await expect(dialog).toContainText("You pick the people next");
  await dialog.getByRole("button", { name: "Continue" }).click();
  await expect(dialog).toContainText("Make a new draft copy of “Night Drive promo”?");
  await dialog.getByRole("button", { name: "Yes, make the copy" }).click();

  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}\/recipients\?copy=1$/);
  await expect(page.getByRole("status").filter({ hasText: "This is a new copy." })).toContainText(
    "Pick who gets it.",
  );
  await expect(page.getByRole("definition").filter({ hasText: "Morning Fog" })).toBeVisible();
  const copies = await query<{ track_id: string; subject_template: string; people: string }>(
    `select c.track_id, c.subject_template,
       (select count(*) from campaign_recipient r where r.campaign_id = c.id) as people
     from campaign c where c.workspace_id = $1 and c.id <> $2`,
    [workspaceId, campaignId],
  );
  expect(copies).toEqual([{ track_id: other?.id, subject_template: "Night Drive", people: "0" }]);
});

test("keyboard focus stays in the dialog when its choices arrive late", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const { campaignId } = await seedSentCampaign(workspaceId);
  await page.goto(`/campaigns/${campaignId}/review`);

  // Hold the server's answer until the loading text's only button has focus:
  // that button goes away when the choices replace it.
  const release = Promise.withResolvers<void>();
  await page.route(`**/campaigns/${campaignId}/review`, async (route) => {
    if (route.request().method() === "POST") await release.promise;
    await route.continue();
  });
  await page.getByRole("button", { name: "Use again", exact: true }).press("Enter");
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("Getting the copy ready…");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  release.resolve();

  await expect(dialog.getByRole("combobox", { name: "Track" })).toBeVisible();
  await expect(dialog.getByRole("heading", { name: "Use this campaign again?" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("combobox", { name: "Track" })).toBeFocused();
});
