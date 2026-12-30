import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { Pool } from "pg";
import { E2E_DATABASE_URL } from "./config";
import { approveAll, openMessage } from "./support/campaign-review";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { giveTracksAudio } from "./support/campaign-message";
import { openDisclosure } from "./support/disclosure";

test.skip(
  !canReachDatabase,
  "set E2E_DATABASE_URL and E2E_AUTH_SECRET to the external instance's database and secret",
);

// Fictional people and example.com addresses only (CLAUDE.md §9). The worker
// is not running here, so approved emails stay in the queue.

// The artist's own device: times on the review step follow it.
test.use({ timezoneId: "Asia/Dubai" });

async function seed(workspaceId: string) {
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
      [workspaceId, trackRow?.id, `Later ${suffix}`, account?.id],
    );
    const contactIds: string[] = [];
    for (const name of ["Wren", "Juno"]) {
      const email = `${name.toLowerCase()}-${suffix}@example.com`;
      const {
        rows: [person],
      } = await pool.query<{ id: string }>(
        `insert into contact (workspace_id, name, email, email_normalized)
         values ($1, $2, $3, $3) returning id`,
        [workspaceId, `${name} Sample ${suffix}`, email],
      );
      contactIds.push(person?.id ?? "");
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
    return { suffix, campaignId: campaignRow?.id ?? "", wrenId: contactIds[0] ?? "" };
  } finally {
    await pool.end();
  }
}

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
  const { suffix, campaignId } = await seed(workspaceId);
  await page.goto(`/campaigns/${campaignId}/review`);

  let later = await openLater(page, "Send later", "Send later");
  await later.getByLabel("Only some people").check();
  // Nobody picked yet, so there is nothing to set.
  await expect(later.getByRole("button", { name: "Send 1 h later" })).toBeDisabled();
  await later.getByLabel(`Wren Sample ${suffix}`).check();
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
  await expect(wren).toContainText(/Goes out about \w+, \w+ \d+, \d+:\d+ [AP]M/);
  // Nobody has to think about time zones.
  await expect(page.getByRole("main")).not.toContainText(/time zone|GMT|UTC|their time/i);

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
    const { campaignId } = await seed(workspaceId);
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

test("hours are those of the device, also when LinkTrack keeps another clock for a release", async ({
  page,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const { suffix, campaignId } = await seed(workspaceId);
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    await pool.query("update workspace set timezone = 'Europe/Berlin' where id = $1", [
      workspaceId,
    ]);
    await pool.query(
      `insert into track (workspace_id, title, status, release_date, release_day_set_at)
       values ($1, 'Night Drive', 'scheduled', current_date + 30, now())`,
      [workspaceId],
    );
    const {
      rows: [sent],
    } = await pool.query<{ sent_at: Date }>(
      `update message m set state = 'sent', sent_at = now() - interval '1 day'
       from campaign_recipient cr
       where cr.id = m.campaign_recipient_id and cr.campaign_id = $1 and m.subject like '%Wren'
       returning m.sent_at`,
      [campaignId],
    );
    await pool.query("update campaign set status = 'active' where id = $1", [campaignId]);
    if (!sent) throw new Error("nothing was marked as sent");
    const inDubai = (at: Date) =>
      new Intl.DateTimeFormat("en-US", { timeStyle: "short", timeZone: "Asia/Dubai" }).format(at);

    await page.goto(`/campaigns/${campaignId}/review`);
    const wren = await openMessage(page, `Wren Sample ${suffix}`);
    await expect(wren).toContainText(new RegExp(`Sent .*${inDubai(sent.sent_at)}`));

    const day = new Date(sent.sent_at.getTime() + 14 * 24 * 60 * 60 * 1000);
    const picked = `${day.toISOString().slice(0, 10)}T09:00`;
    await wren.locator('input[type="datetime-local"]').fill(picked);
    await wren.getByRole("form").getByRole("button").click();
    await expect(wren.getByText("Saved. The follow-up")).toBeVisible();
    const {
      rows: [saved],
    } = await pool.query<{ at: Date }>(
      `select follow_up_at as at from campaign_recipient
       where campaign_id = $1 and follow_up_at is not null`,
      [campaignId],
    );
    expect(saved?.at.toISOString()).toBe(new Date(`${picked}:00+04:00`).toISOString());
  } finally {
    await pool.end();
  }
});

test("correcting an address after approving asks for a new approval", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const { suffix, campaignId, wrenId } = await seed(workspaceId);
  await page.goto(`/campaigns/${campaignId}/review`);
  await approveAll(page, 2);

  await page.goto(`/contacts/${wrenId}`);
  await openDisclosure(page, "Edit details");
  const right = `wren-new-${suffix}@example.com`;
  await page.getByLabel("Email", { exact: true }).fill(right);
  await page.getByRole("button", { name: "Save changes" }).click();
  const saved = page.getByRole("status").filter({ hasText: "Saved." });
  await expect(saved).toContainText(
    "An email you had approved for the old address is a draft again.",
  );
  await saved.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("saved.png") });
  await saved.getByRole("link", { name: "Check and approve in Campaigns" }).click();
  await expect(page).toHaveURL(/\/campaigns$/);

  await page.goto(`/campaigns/${campaignId}/review`);
  const wren = await openMessage(page, `Wren Sample ${suffix}`);
  await expect(wren).toContainText("this person’s email address changed after you approved this");
  await expect(wren.getByText(right)).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("review.png"), fullPage: true });
  // The other email keeps its approval.
  await approveAll(page, 1);
  await expect(wren).not.toContainText("address changed after you approved this");
});
