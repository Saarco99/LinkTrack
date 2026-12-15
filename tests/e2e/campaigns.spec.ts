import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { Pool } from "pg";
import { E2E_DATABASE_URL } from "./config";
import { canReachDatabase, signInAsNewMember } from "./support/member";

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
async function seedLibrary(): Promise<Library> {
  const suffix = randomBytes(4).toString("hex");
  const trackTitle = `Harbour Lights ${suffix}`;
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    const workspace = await pool.query<{ id: string }>(
      "select id from workspace order by created_at limit 1",
    );
    const workspaceId = workspace.rows[0]?.id;
    if (!workspaceId) throw new Error("no e2e workspace");
    await pool.query(
      `insert into artist_profile (workspace_id, display_name) values ($1, 'Nova Lights')
       on conflict do nothing`,
      [workspaceId],
    );
    await pool.query(
      `insert into track (workspace_id, title, version, bpm) values ($1, $2, 'Extended Mix', 124)`,
      [workspaceId, trackTitle],
    );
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
  await page.getByRole("link", { name: "Campaigns" }).click();
  await page.getByRole("link", { name: "New campaign" }).click();
  await page.getByLabel("Campaign name").fill(`Promo ${suffix}`);
  await page
    .getByLabel("Track")
    .selectOption({ label: `${trackTitle} (Extended Mix) (no streaming link yet)` });
  await page.getByLabel("Send from").selectOption({ label: `Studio ${suffix} <nova@example.com>` });
  await page.getByRole("button", { name: "Create campaign" }).click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}\/recipients$/);
  await expect(page.getByRole("heading", { name: `Promo ${suffix}` })).toBeVisible();
}

test("an artist builds a campaign and approves every message", async ({ page }) => {
  // Signing in first creates the workspace on an empty database.
  await signInAsNewMember(page);
  const library = await seedLibrary();
  const { suffix, trackTitle } = library;
  await createCampaign(page, library);

  // Recipients: blocked contacts say why and cannot be picked.
  await page.getByLabel("Search").fill(suffix);
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByLabel(`Quinn Sample ${suffix}`)).toBeDisabled();
  await expect(page.getByText("Do not contact", { exact: true })).toBeVisible();
  await page.getByLabel(`Wren Sample ${suffix}`).check();
  await page.getByLabel(`Juno Sample ${suffix}`).check();
  await page.getByRole("button", { name: "Add 2 contacts" }).click();
  await expect(page.getByRole("status").filter({ hasText: "2 contacts added." })).toBeVisible();
  await expect(page.getByRole("heading", { name: "In this campaign (2)" })).toBeVisible();

  // Message: live checks before anything is saved.
  await page.getByRole("link", { name: "Next: write the message" }).click();
  const subject = page.getByLabel("Subject");
  await subject.fill("{{nope}} for {{first_name}}");
  await expect(page.getByText("{{nope}} is not a merge field.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save and write 2 messages" })).toBeDisabled();
  await subject.fill("{{track}} for ");
  await page.getByRole("button", { name: "Insert Recipient's first name" }).click();
  await expect(subject).toHaveValue("{{track}} for {{first_name}}");
  await page.getByRole("button", { name: "Save and write 2 messages" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Saved. 2 drafts updated." }),
  ).toBeVisible();

  // Review: each message as delivered, with the private link masked.
  await page.getByRole("link", { name: "Review messages" }).first().click();
  const wren = page.getByRole("article", { name: `Wren Sample ${suffix}` });
  await expect(wren).toContainText(`${trackTitle} (Extended Mix) for Wren`);
  await expect(wren).toContainText("Hi Wren,");
  await expect(wren).toContainText("/l/••••••••");
  await expect(wren).toContainText("Prefer not to receive messages like this? Opt out here:");
  await expect(wren).toContainText("/l/••••••••/opt-out");

  // A personal text for one recipient.
  const juno = page.getByRole("article", { name: `Juno Sample ${suffix}` });
  await juno.getByText("Edit this message").click();
  await juno
    .getByRole("textbox", { name: "Message" })
    .fill("Juno, this one is for your Sunday set:\n{{listen_link}}");
  await juno.getByRole("button", { name: "Save this message" }).click();
  await expect(juno).toContainText("Juno, this one is for your Sunday set:");

  await page.getByRole("button", { name: "Approve all 2 messages" }).click();
  await expect(wren.getByText("Approved", { exact: true })).toBeVisible();
  await expect(juno.getByText("Approved", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Nothing to approve" })).toBeDisabled();

  // Cancelling and reopening needs a new approval.
  await wren.getByRole("button", { name: "Cancel" }).click();
  await expect(wren.getByText("Cancelled", { exact: true })).toBeVisible();
  await wren.getByRole("button", { name: "Back to draft" }).click();
  await expect(wren.getByText("Draft", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve 1 message" })).toBeEnabled();
});
