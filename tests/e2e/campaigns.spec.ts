import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { Pool } from "pg";
import { E2E_DATABASE_URL } from "./config";
import { openSettings } from "./support/campaign-settings";
import { approveAll, openMessage } from "./support/campaign-review";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { giveTracksAudio } from "./support/campaign-message";

test.skip(
  !canReachDatabase,
  "set E2E_DATABASE_URL and E2E_AUTH_SECRET to the external instance's database and secret",
);

// Fictional people and example.com addresses only (CLAUDE.md §9). Specs share
// one workspace, so every name carries a suffix and lists are searched by it.

interface Library {
  suffix: string;
  trackTitle: string;
}

/**
 * The mail account screen is not part of this flow, so the account is written
 * directly. The wizard never reads its credentials, and this spec sends nothing.
 */
async function seedLibrary(workspaceId: string): Promise<Library> {
  const suffix = randomBytes(4).toString("hex");
  const trackTitle = `Harbour Lights ${suffix}`;
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    await pool.query(
      `insert into artist_profile (workspace_id, display_name) values ($1, 'Nova Lights')
       on conflict (workspace_id) do update set display_name = excluded.display_name`,
      [workspaceId],
    );
    await pool.query(
      `insert into track (workspace_id, title, version, bpm) values ($1, $2, 'Extended Mix', 124)`,
      [workspaceId, trackTitle],
    );
    await giveTracksAudio(workspaceId);
    await pool.query(
      `insert into channel_account (workspace_id, label, from_name, from_email, smtp_host,
         smtp_port, smtp_security, smtp_username, credentials_encrypted)
       values ($1, $2, 'Nova Lights', 'nova@example.com', 'smtp.example.com', 587, 'starttls',
         'nova@example.com', 'not-used-by-this-spec')`,
      [workspaceId, `Studio ${suffix}`],
    );
    for (const [name, doNotContact] of [
      ["Wren", false],
      ["Juno", false],
      ["Quinn", true],
    ] as const) {
      await pool.query(
        `insert into contact (workspace_id, name, email, email_normalized, do_not_contact)
         values ($1, $2, $3, $3, $4)`,
        [
          workspaceId,
          `${name} Sample ${suffix}`,
          `${name.toLowerCase()}-${suffix}@example.com`,
          doNotContact,
        ],
      );
    }
  } finally {
    await pool.end();
  }
  return { suffix, trackTitle };
}

async function createCampaign(page: Page, { suffix, trackTitle }: Library) {
  await page.getByRole("link", { name: "Campaigns", exact: true }).click();
  await page.getByRole("link", { name: "New campaign" }).click();
  await page.getByLabel("Campaign name").fill(`Promo ${suffix}`);
  await page
    .getByLabel("Track", { exact: true })
    .selectOption({ label: `${trackTitle} (Extended Mix)` });
  await openSettings(page);
  await page.getByLabel("Send from").selectOption({ label: `Studio ${suffix} <nova@example.com>` });
  await page.getByLabel("Plays per person").selectOption({ label: "3 plays" });
  await page.getByRole("button", { name: "Next: pick people" }).click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}\/recipients$/);
  await expect(page.getByRole("status").filter({ hasText: "Saved as a draft." })).toBeFocused();
  await expect(page.getByRole("heading", { name: `Promo ${suffix}` })).toBeVisible();
}

test("an artist builds a campaign and approves every message", async ({ page }) => {
  // A workspace of its own: the seeded mail account must not leak into other specs.
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const library = await seedLibrary(workspaceId);
  const { suffix, trackTitle } = library;
  await createCampaign(page, library);

  // Clearing the filters empties the form, so the next search starts fresh.
  await page.getByLabel("Search").fill("nobody");
  await expect(page.getByText("No contacts match these filters.")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByLabel("Search")).toHaveValue("");

  // Recipients: blocked contacts say why and cannot be picked.
  await page.getByLabel("Search").fill(suffix);
  await expect(page.getByLabel(`Quinn Sample ${suffix}`, { exact: true })).toBeDisabled();
  await expect(page.getByText("Do not contact", { exact: true })).toBeVisible();
  await page.getByLabel(`Wren Sample ${suffix}`, { exact: true }).check();
  // The row says in words how it goes out; with one way there is nothing to change.
  const wrenRow = page.getByRole("listitem").filter({ hasText: `Wren Sample ${suffix}` });
  await expect(wrenRow.getByText("Email", { exact: true })).toBeVisible();
  await expect(wrenRow.getByRole("button")).toHaveAccessibleName(/^Tell me when /);
  await page.getByLabel(`Juno Sample ${suffix}`, { exact: true }).check();
  await page.getByRole("button", { name: "Add 2 and pick more" }).click();
  await expect(page.getByRole("status").filter({ hasText: "2 messages added." })).toBeVisible();
  await expect(page.getByRole("heading", { name: "In this campaign (2)" })).toBeVisible();

  // Each recipient's link starts from the campaign's settings and can be changed alone.
  await expect(
    page.getByRole("definition").filter({ hasText: "up to 3 plays each" }),
  ).toBeVisible();
  const junoAccess = page.getByRole("group", { name: `Listening link for Juno Sample ${suffix}` });
  await expect(junoAccess.getByLabel("Plays")).toHaveValue("3");
  await expect(junoAccess.getByText("0 of 3 plays used")).toBeVisible();
  await expect(junoAccess.getByLabel("Download")).not.toBeChecked();
  await junoAccess.getByLabel("Download").check();
  await junoAccess.getByLabel("Plays").selectOption({ label: "No limit" });
  // Both are saved as they are changed.
  await expect(junoAccess.getByRole("status")).toHaveText("Saved");
  await expect(junoAccess.getByText("Not played yet")).toBeVisible();
  await page.reload();
  await expect(junoAccess.getByLabel("Download")).toBeChecked();
  await expect(junoAccess.getByLabel("Plays")).toHaveValue("");
  const wrenAccess = page.getByRole("group", { name: `Listening link for Wren Sample ${suffix}` });
  await expect(wrenAccess.getByLabel("Plays")).toHaveValue("3");

  // Message: live checks before anything is saved.
  await page.getByRole("button", { name: "Next: write the message" }).click();
  const subject = page.getByRole("textbox", { name: "Subject" });
  await subject.fill("EXCLUSIVE PREMIERE!!!");
  await expect(page.getByText("Subject has promotional wording or styling")).toBeVisible();
  await expect(page.getByText("Might land in Promotions")).toBeVisible();
  await page.getByRole("button", { name: "Use this" }).first().click();
  await expect(subject).toHaveText("Name, a track for you");
  await expect(page.getByText("Looks personal")).toBeVisible();

  await subject.fill("{{nope}} for {{first_name}}");
  await expect(page.getByText("LinkTrack can't fill in “nope”.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Next: review 2 messages" })).toBeDisabled();
  await subject.fill("{{track}} for ");
  await page.getByRole("button", { name: "Add Name" }).click();
  await expect(subject).toHaveText("Track for Name");
  await page.getByRole("button", { name: "Next: review 2 messages" }).click();

  // Review: each message as delivered, with the private link masked.
  await expect(page).toHaveURL(/\/review$/);
  await expect(
    page.getByRole("status").filter({ hasText: "Message saved. 2 drafts updated." }),
  ).toBeVisible();
  const wren = await openMessage(page, `Wren Sample ${suffix}`);
  await expect(wren).toContainText(`${trackTitle} (Extended Mix) for Wren`);
  await expect(wren).toContainText("Hi Wren,");
  await expect(wren).toContainText("/l/••••••••");
  await expect(wren).toContainText("Not for you? Let me know here:");
  await expect(wren).toContainText("/l/••••••••/opt-out");

  // A personal text for one recipient.
  const juno = await openMessage(page, `Juno Sample ${suffix}`);
  await juno.getByText("Edit this message").click();
  await juno
    .getByRole("textbox", { name: "Message" })
    .fill("Juno, this one is for your Sunday set:\n{{listen_link}}");
  // Approving saves the change first, so the text approved is the one on screen.
  await juno.getByRole("button", { name: /^Approve and send/ }).click();
  await expect(juno.getByText("Waiting to send", { exact: true })).toBeVisible();
  await expect(juno).toContainText("Juno, this one is for your Sunday set:");

  await approveAll(page, 1);
  await expect(wren.getByText("Waiting to send", { exact: true })).toBeVisible();
  await expect(juno.getByText("Waiting to send", { exact: true })).toBeVisible();
  // The worker is not running here, so both stay in the paced queue.
  const sending = page.getByRole("region", { name: "Sending" });
  await expect(sending.getByRole("status")).toHaveText("0 sent, 2 waiting to send.");
  await expect(sending).toContainText("at most 50 a day");
  await expect(page.getByText("Everything is approved.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Approve and send/ })).toHaveCount(0);

  // Cancelling and reopening needs a new approval.
  await wren.getByRole("button", { name: "Cancel" }).click();
  await expect(wren.getByText("Cancelled", { exact: true })).toBeVisible();
  await wren.getByRole("button", { name: "Back to draft" }).click();
  await expect(wren.getByText("Draft", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve and send 1 message" })).toBeEnabled();

  const campaignId = page.url().match(/\/campaigns\/([0-9a-f-]{36})\/review$/)?.[1];
  if (!campaignId) throw new Error("campaign review URL did not contain its id");
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    await pool.query(
      `update message set state = 'sent', sent_at = $3
       where workspace_id = $1 and kind = 'initial'
         and campaign_recipient_id = (
           select cr.id from campaign_recipient cr
           join contact c on c.workspace_id = cr.workspace_id and c.id = cr.contact_id
           where cr.workspace_id = $1 and cr.campaign_id = $2 and c.name = $4
         )`,
      [
        workspaceId,
        campaignId,
        new Date(Date.now() - 8 * 24 * 60 * 60 * 1000),
        `Juno Sample ${suffix}`,
      ],
    );
  } finally {
    await pool.end();
  }
  await page.reload();
  await page.setViewportSize({ width: 390, height: 844 });
  await openMessage(page, `Juno Sample ${suffix}`);
  const schedule = juno.getByRole("form", { name: /^Follow up with/ });
  await expect(schedule).toBeVisible();
  const scheduleBounds = await schedule.boundingBox();
  expect(scheduleBounds?.width).toBeLessThanOrEqual(390);
  const dateTime = schedule.getByLabel("LinkTrack writes a draft on");
  const minimum = await dateTime.getAttribute("min");
  if (!minimum) throw new Error("follow-up date picker did not set a minimum");
  const later = new Date(`${minimum}:00Z`);
  later.setUTCDate(later.getUTCDate() + 1);
  const selected = `${later.getUTCFullYear()}-${String(later.getUTCMonth() + 1).padStart(2, "0")}-${String(later.getUTCDate()).padStart(2, "0")}T${String(later.getUTCHours()).padStart(2, "0")}:${String(later.getUTCMinutes()).padStart(2, "0")}`;
  await dateTime.fill(selected);
  await schedule.getByRole("button", { name: "Save date and time" }).click();
  await expect(schedule.getByRole("status")).toHaveText(
    "Saved. The follow-up still needs your approval.",
  );

  await page.goto("/settings/email");
  const unsubscribeHeader = page.getByLabel("Let mail apps show an Unsubscribe button");
  await page.getByText("Advanced", { exact: true }).click();
  await expect(unsubscribeHeader).not.toBeChecked();
  await unsubscribeHeader.check();
  await page
    .getByLabel("Opt-out line", { exact: true })
    .fill("If you would rather not hear from me:\n{{unsubscribe_url}}");
  await page.getByRole("button", { name: "Save these settings" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Settings saved." })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Let mail apps show an Unsubscribe button")).toBeChecked();
  await expect(page.getByLabel("Opt-out line", { exact: true })).toHaveValue(
    "If you would rather not hear from me:\n{{unsubscribe_url}}",
  );

  // The artist may leave the line out; the setting says what that means.
  const lineSwitch = page.getByLabel("End messages with an opt-out line");
  await expect(lineSwitch).toBeChecked();
  await lineSwitch.uncheck();
  await expect(page.getByRole("note")).toContainText("People can still stop your messages");
  await page.getByRole("button", { name: "Save these settings" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Settings saved." })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("End messages with an opt-out line")).not.toBeChecked();
  // The wording is kept for turning the line back on.
  await expect(page.getByLabel("Opt-out line", { exact: true })).toHaveValue(
    "If you would rather not hear from me:\n{{unsubscribe_url}}",
  );
});
