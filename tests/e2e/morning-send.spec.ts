import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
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
  await expect(page.getByRole("button", { name: "Approve and send 2 messages" })).toBeVisible();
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

const openLater = async (page: Page, button: string, title: string) => {
  // A press before the page is ready does nothing, so it is repeated.
  await expect(async () => {
    await page.getByRole("button", { name: button, exact: true }).first().click({ timeout: 1000 });
    await expect(page.getByRole("dialog", { name: title })).toBeVisible({ timeout: 1000 });
  }).toPass();
  return page.getByRole("dialog", { name: title });
};

test("an artist sends to one person later, changes it while it waits and takes it off", async ({
  page,
}, testInfo) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const { suffix, campaignId } = await seed(workspaceId, zoneOutsideTheMorning());
  await page.goto(`/campaigns/${campaignId}/review`);

  let later = await openLater(page, "Send later", "Send later");
  await later.getByLabel("Only some people").check();
  // Nobody picked yet, so there is nothing to set.
  await expect(later.getByRole("button", { name: "Send 1 h later" })).toBeDisabled();
  await later.getByLabel(`Wren Sample ${suffix}`).check();
  await expect(later).toContainText(/Wren Sample .+ their time/);
  await later.getByRole("slider", { name: "Hours" }).fill("7");
  await later.getByRole("slider", { name: "Minutes" }).focus();
  await page.keyboard.type("30");
  await expect(later).toContainText(/If you approve now: goes out about .+/);
  await page.screenshot({ path: testInfo.outputPath("send-later.png") });
  await later.getByRole("button", { name: "Send 7 h 30 min later" }).click();
  await expect(later).toHaveCount(0);
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(page.getByText("1 email goes out later.")).toBeVisible();

  const wren = await openMessage(page, `Wren Sample ${suffix}`);
  const juno = await openMessage(page, `Juno Sample ${suffix}`);
  await expect(wren.getByText("7 h 30 min later", { exact: true })).toBeVisible();
  await expect(juno.getByText("later", { exact: true })).toHaveCount(0);

  // The question before sending says that one of them waits.
  await page.getByRole("button", { name: "Approve and send 2 messages" }).click();
  await expect(page.getByRole("alertdialog")).toContainText(
    "1 email goes out from nova@example.com later",
  );
  await page.getByRole("alertdialog").getByRole("button", { name: "Go back" }).click();
  await approveAll(page, 2);
  const sending = page.getByRole("region", { name: "Sending" });
  await expect(sending).toContainText("1 email waits until the time you set.");
  await expect(wren).toContainText(/Goes out about .+ GMT\+4 · .+ their time/);

  const waits = async () => {
    const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
    try {
      const { rows } = await pool.query<{ minutes: number | null }>(
        `select round(extract(epoch from m.send_after - now()) / 60)::int as minutes
         from message m join campaign_recipient cr on cr.id = m.campaign_recipient_id
         where cr.campaign_id = $1 order by m.send_after nulls last`,
        [campaignId],
      );
      return rows.map((row) => row.minutes);
    } finally {
      await pool.end();
    }
  };
  const [held, atOnce] = await waits();
  expect(held).toBeGreaterThan(445);
  expect(held).toBeLessThanOrEqual(450);
  expect(atOnce).toBeNull();

  later = await openLater(page, "Sends 7 h 30 min later", `Send later to Wren Sample ${suffix}`);
  await later.getByRole("button", { name: "1 day", exact: true }).click();
  await later.getByRole("button", { name: "Send 1 day later" }).click();
  await expect(wren.getByText("1 day later", { exact: true })).toBeVisible();
  expect((await waits())[0]).toBeGreaterThan(1435);

  later = await openLater(page, "Sends 1 day later", `Send later to Wren Sample ${suffix}`);
  // Approved already, so it says that this lets the email go.
  await expect(later).toContainText("goes out as soon as your sending pace allows");
  await later.getByRole("button", { name: "No delay" }).click();
  await expect(wren.getByRole("button", { name: "Send later" })).toBeVisible();
  expect(await waits()).toEqual([null, null]);
});

test.describe("send later on a small phone", () => {
  test.use({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });

  test("the window fits, also right-to-left", async ({ page }, testInfo) => {
    const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
    const { campaignId } = await seed(workspaceId, zoneOutsideTheMorning());
    await page.goto(`/campaigns/${campaignId}/review`);
    const later = await openLater(page, "Send later", "Send later");
    await later.getByLabel("Only some people").check();
    const wheel = later.getByRole("group", { name: "How long to wait" });
    for (const direction of ["ltr", "rtl"]) {
      await page.evaluate((dir) => document.documentElement.setAttribute("dir", dir), direction);
      const sideways = await later.evaluate((box) => box.scrollWidth - box.clientWidth);
      expect(sideways).toBeLessThanOrEqual(0);
      await wheel.scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath(`send-later-${direction}.png`) });
    }
    await later.getByRole("button", { name: "3 h", exact: true }).tap();
    await later.getByLabel("All 2 people who get an email").check();
    await later.getByRole("button", { name: "Send 3 h later" }).tap();
    await expect(page.getByText("2 emails go out later.")).toBeVisible();
  });
});
