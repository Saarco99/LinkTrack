import { randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import { E2E_DATABASE_URL } from "./config";
import { approveAll, openMessage } from "./support/campaign-review";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { openDisclosure } from "./support/disclosure";
import { giveTracksAudio } from "./support/campaign-message";

test.skip(
  !canReachDatabase,
  "set E2E_DATABASE_URL and E2E_AUTH_SECRET to the external instance's database and secret",
);

// Fictional people and example.com addresses only (CLAUDE.md §9). The worker
// is not running here, so approved emails stay in the queue.

// The artist's own device: times on the review step follow it.
test.use({ timezoneId: "Asia/Dubai" });

/** A zone where it is now afternoon or evening: its morning window is tomorrow. */
function zoneOutsideTheMorning(): string {
  const zones = [
    "Pacific/Honolulu",
    "America/Los_Angeles",
    "America/New_York",
    "Europe/Berlin",
    "Asia/Kolkata",
    "Asia/Tokyo",
    "Australia/Sydney",
  ];
  const zone = zones.find((timeZone) => {
    const hour = Number(
      new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(
        new Date(),
      ),
    );
    return hour >= 12 && hour < 22;
  });
  if (!zone) throw new Error("no zone in the afternoon");
  return zone;
}

async function seed(workspaceId: string, timeZone: string | null) {
  const suffix = randomBytes(4).toString("hex");
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    await pool.query(
      `insert into artist_profile (workspace_id, display_name) values ($1, 'Nova Lights')
       on conflict (workspace_id) do update set display_name = excluded.display_name`,
      [workspaceId],
    );
    const {
      rows: [trackRow],
    } = await pool.query<{ id: string }>(
      `insert into track (workspace_id, title) values ($1, $2) returning id`,
      [workspaceId, `Harbour Lights ${suffix}`],
    );
    await giveTracksAudio(workspaceId);
    const {
      rows: [account],
    } = await pool.query<{ id: string }>(
      `insert into channel_account (workspace_id, label, from_name, from_email, smtp_host,
         smtp_port, smtp_security, smtp_username, credentials_encrypted)
       values ($1, $2, 'Nova Lights', 'nova@example.com', 'smtp.example.com', 587, 'starttls',
         'nova@example.com', 'not-used-by-this-spec') returning id`,
      [workspaceId, `Studio ${suffix}`],
    );
    const {
      rows: [campaignRow],
    } = await pool.query<{ id: string }>(
      `insert into campaign (workspace_id, track_id, name, channel_account_id, subject_template,
         body_template, link_expiry_days)
       values ($1, $2, $3, $4, 'A track for {{first_name}}',
         'Hi {{first_name}},\n\n{{listen_link}}\n\nNova', 30) returning id`,
      [workspaceId, trackRow?.id, `Morning ${suffix}`, account?.id],
    );
    for (const [name, zone] of [
      ["Wren", timeZone],
      ["Juno", null],
    ] as const) {
      const email = `${name.toLowerCase()}-${suffix}@example.com`;
      const {
        rows: [person],
      } = await pool.query<{ id: string }>(
        `insert into contact (workspace_id, name, email, email_normalized, timezone)
         values ($1, $2, $3, $3, $4) returning id`,
        [workspaceId, `${name} Sample ${suffix}`, email, zone],
      );
      const {
        rows: [recipient],
      } = await pool.query<{ id: string }>(
        `insert into campaign_recipient (workspace_id, campaign_id, contact_id, channel,
           display_name_snapshot)
         values ($1, $2, $3, 'email', $4) returning id`,
        [workspaceId, campaignRow?.id, person?.id, `${name} Sample ${suffix}`],
      );
      await pool.query(
        `insert into message (workspace_id, campaign_recipient_id, channel_account_id,
           to_address, subject, body)
         values ($1, $2, $3, $4, $5, $6)`,
        [
          workspaceId,
          recipient?.id,
          account?.id,
          email,
          `A track for ${name}`,
          `Hi ${name},\n\n{{listen_link}}\n\nNova`,
        ],
      );
    }
    return { suffix, campaignId: campaignRow?.id ?? "" };
  } finally {
    await pool.end();
  }
}

test("an artist can have approved emails wait for each person's morning", async ({
  page,
}, testInfo) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const zone = zoneOutsideTheMorning();
  const { suffix, campaignId } = await seed(workspaceId, zone);

  await page.goto(`/campaigns/${campaignId}/review`);
  const morning = page.getByLabel("Deliver in each person’s morning");
  await expect(morning).not.toBeChecked();
  await morning.check();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();

  const wren = await openMessage(page, `Wren Sample ${suffix}`);
  const juno = await openMessage(page, `Juno Sample ${suffix}`);
  await expect(wren).toContainText(/If you approve now: goes out about .+ GMT\+4 · .+ their time/);
  await expect(juno).toContainText(/If you approve now: goes out about .+ · no time zone/);
  await page.screenshot({
    path: testInfo.outputPath("review-before-approval.png"),
    fullPage: true,
  });

  await approveAll(page, 2);
  await expect(wren.getByText("Waiting to send", { exact: true })).toBeVisible();
  await expect(wren).toContainText(/Goes out about .+ GMT\+4 · .+ their time/);
  const sending = page.getByRole("region", { name: "Sending" });
  await expect(sending).toContainText("1 email waits for that person’s morning.");
  await page.screenshot({ path: testInfo.outputPath("review-approved.png"), fullPage: true });

  // Turning it off lets Wren's email go as soon as the pace allows.
  await morning.uncheck();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(sending).not.toContainText("morning");
  await expect(morning).not.toBeChecked();
  await page.reload();
  await expect(morning).not.toBeChecked();

  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    const { rows } = await pool.query<{ send_after: Date | null }>(
      `select m.send_after from message m
       join campaign_recipient cr on cr.id = m.campaign_recipient_id
       where cr.campaign_id = $1`,
      [campaignId],
    );
    expect(rows.map((row) => row.send_after)).toEqual([null, null]);
  } finally {
    await pool.end();
  }

  // On a phone the switch and the times still fit.
  await morning.check();
  await expect(sending).toContainText("1 email waits for that person’s morning.");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: testInfo.outputPath("review-phone.png"), fullPage: true });
});

test("the morning choice is hidden when nobody has a time zone", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const { campaignId } = await seed(workspaceId, null);
  await page.goto(`/campaigns/${campaignId}/review`);
  await expect(page.getByRole("button", { name: "Approve and send all 2 messages" })).toBeVisible();
  await expect(page.getByLabel("Deliver in each person’s morning")).toHaveCount(0);
});

test("an artist types a city to set a contact's time zone", async ({ page }, testInfo) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const suffix = randomBytes(4).toString("hex");
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  let contactId: string | undefined;
  try {
    const { rows } = await pool.query<{ id: string }>(
      `insert into contact (workspace_id, name, email, email_normalized)
       values ($1, $2, $3, $3) returning id`,
      [workspaceId, `Ines Sample ${suffix}`, `ines-${suffix}@example.com`],
    );
    contactId = rows[0]?.id;
  } finally {
    await pool.end();
  }

  await page.goto(`/contacts/${contactId}`);
  await openDisclosure(page, "Edit details");
  const field = page.getByLabel("Time zone");
  await expect(field).toHaveAttribute("list", "timezone-choices");
  await expect(page.locator('#timezone-choices option[value="Europe/Berlin"]')).toHaveCount(1);
  await field.fill("Nowhere/Atlantis");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Use a time zone name, like Europe/Berlin.")).toBeVisible();
  await field.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("contact-time-zone-error.png") });

  await field.fill("europe/berlin");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
  await page.reload();
  await openDisclosure(page, "Edit details");
  await expect(page.getByLabel("Time zone")).toHaveValue("Europe/Berlin");
});
