import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import { E2E_DATABASE_URL } from "./config";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { giveTracksAudio } from "./support/campaign-message";

test.skip(
  !canReachDatabase,
  "set E2E_DATABASE_URL and E2E_AUTH_SECRET to the external instance's database and secret",
);

// Fictional people and example.com addresses only (CLAUDE.md §9). The mail
// account is written directly; this spec drafts messages and sends nothing.

async function seed(workspaceId: string) {
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    await pool.query(
      `insert into artist_profile (workspace_id, display_name) values ($1, 'Nova Lights')`,
      [workspaceId],
    );
    await pool.query(
      `insert into channel_account (workspace_id, label, from_name, from_email, smtp_host,
         smtp_port, smtp_security, smtp_username, credentials_encrypted)
       values ($1, 'Studio', 'Nova Lights', 'nova@example.com', 'smtp.example.com', 587,
         'starttls', 'nova@example.com', 'not-used-by-this-spec')`,
      [workspaceId],
    );
    for (const [name, alias, tags] of [
      ["Mara Example", "DJ Mara", ["techno djs"]],
      ["Ines Example", null, ["techno djs"]],
      ["Theo Example", null, ["labels"]],
    ] as const) {
      const email = `${name.split(" ")[0]?.toLowerCase()}@example.com`;
      await pool.query(
        `insert into contact (workspace_id, name, alias, email, email_normalized, tags)
         values ($1, $2, $3, $4, $4, $5)`,
        [workspaceId, name, alias, email, tags],
      );
    }
  } finally {
    await pool.end();
  }
}

test("a preset drafts a whole campaign for every new track", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await seed(workspaceId);

  await page.goto("/campaigns");
  await page.getByRole("link", { name: "Presets" }).click();
  await page.getByRole("link", { name: "New preset" }).click();

  // Error state: a preset needs a name.
  await page.getByRole("button", { name: "Save preset" }).click();
  await expect(page.getByText("This field is required.")).toBeVisible();

  await page.getByLabel("Preset name").fill("Techno DJs");
  await page.getByLabel("Send to").selectOption("techno djs");
  const subject = page.getByRole("textbox", { name: "Subject" });
  await subject.fill("{{track}} for {{nickname}}");
  await expect(subject).toHaveText("Track for Nickname");
  await page.getByLabel("Draft a campaign automatically for every new track").check();
  await page.getByRole("button", { name: "Save preset" }).click();
  await expect(page.getByText("Preset saved.")).toBeVisible();
  await expect(page.getByText("Drafts for every new track")).toBeVisible();

  // The automation: a new track gets a campaign with every message drafted.
  await page.goto("/tracks/new");
  await page.getByLabel("Title", { exact: true }).fill("Harbour Lights");
  await page.getByRole("button", { name: "Create track" }).click();
  await expect(page.getByText("A campaign was drafted from your preset.")).toBeVisible();

  // One click from the track drafts another campaign and opens its review.
  await page.getByRole("button", { name: "Send to Techno DJs" }).click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}\/review$/);
  await expect(page.getByRole("heading", { name: "Harbour Lights: Techno DJs" })).toBeVisible();
  const mara = page.getByRole("article", { name: "Mara Example" });
  await expect(mara).toContainText("Harbour Lights for DJ Mara");
  await expect(mara.getByText("Draft", { exact: true })).toBeVisible();
  await expect(page.getByRole("article", { name: "Ines Example" })).toContainText(
    "Harbour Lights for Ines",
  );
  await expect(page.getByRole("article", { name: "Theo Example" })).toHaveCount(0);

  // The track has no audio, so there is nothing to approve yet: the page says
  // what to add and leads there.
  const approve = page.getByRole("button", { name: "Approve and send all 2 messages" });
  const notice = page.getByRole("alert").filter({ hasText: "This track has nothing to play yet" });
  await expect(notice).toBeVisible();
  await expect(approve).toHaveCount(0);
  await expect(notice.getByRole("link", { name: "Add audio" })).toHaveAttribute(
    "href",
    /^\/tracks\/[0-9a-f-]{36}#audio-heading$/,
  );
  await giveTracksAudio(workspaceId);
  await page.reload();
  await expect(approve).toBeEnabled();
  await expect(notice).toHaveCount(0);
});

test("an artist without a connected email makes a preset and uses it by hand", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  let trackId: string | undefined;
  try {
    const { rows } = await pool.query<{ id: string }>(
      `insert into track (workspace_id, title) values ($1, 'Harbour Lights') returning id`,
      [workspaceId],
    );
    trackId = rows[0]?.id;
    await pool.query(
      `insert into contact (workspace_id, name, instagram_handle, tags)
       values ($1, 'Kai Example', 'kai.example', '{techno djs}')`,
      [workspaceId],
    );
  } finally {
    await pool.end();
  }

  await page.goto("/campaigns/presets");
  await page.getByRole("link", { name: "Make your first preset" }).click();
  await expect(page.getByText("Your email is not connected yet.")).toBeVisible();
  await expect(page.getByLabel("Send from")).toHaveCount(0);
  await page.getByLabel("Preset name").fill("Techno DJs");
  await page.getByLabel("Send to").selectOption("techno djs");
  await page.getByRole("button", { name: "Save preset" }).click();
  await expect(page.getByText("Preset saved.")).toBeVisible();

  await page.goto(`/tracks/${trackId}`);
  await page.getByRole("button", { name: "Send to Techno DJs" }).click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}\/review$/);
  await expect(page.getByRole("article", { name: "Kai Example" })).toBeVisible();
});
