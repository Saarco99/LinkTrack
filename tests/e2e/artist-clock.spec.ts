import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { Pool } from "pg";
import { E2E_MAIL_BASE_URL, E2E_MAIL_DATABASE_URL } from "./config";
import { signInAsNewMember } from "./support/member";
import { openDisclosure } from "./support/disclosure";

// An artist in Los Angeles sees one day everywhere: that of their own clock,
// also in the evening, when it is the next day in UTC. Fictional data only.
// The second instance has plans, which the catalog needs.

test.skip(!!process.env.E2E_EXTERNAL_BASE_URL, "needs the suite's own second instance");
test.use({ baseURL: E2E_MAIL_BASE_URL, timezoneId: "America/Los_Angeles" });

/** Half past ten in the evening of March 9 in Los Angeles. */
const EVENING = "2026-03-10T05:30:00Z";
const THEIR_DAY = "Mar 9, 2026";
const NEXT_DAY = /Mar 10/;

async function query<Row extends object>(text: string, values: unknown[]): Promise<Row[]> {
  const pool = new Pool({ connectionString: E2E_MAIL_DATABASE_URL, max: 1 });
  try {
    return (await pool.query<Row>(text, values)).rows;
  } finally {
    await pool.end();
  }
}

async function insert(text: string, values: unknown[]): Promise<string> {
  const [row] = await query<{ id: string }>(`${text} returning id`, values);
  if (!row) throw new Error("insert returned no row");
  return row.id;
}

async function artistInLosAngeles(page: Page) {
  const { workspaceId, userId } = await signInAsNewMember(page, {
    ownWorkspace: true,
    secondInstance: true,
  });
  await expect
    .poll(async () => {
      const [row] = await query<{ timezone: string }>(
        "select timezone from workspace where id = $1",
        [workspaceId],
      );
      return row?.timezone;
    })
    .toBe("America/Los_Angeles");
  const email = `mara-${randomUUID()}@example.com`;
  const contactId = await insert(
    `insert into contact (workspace_id, name, email, email_normalized, tags, last_contacted_at)
     values ($1, 'Mara Example', $2, $2, '{club djs}', $3)`,
    [workspaceId, email, EVENING],
  );
  return { workspaceId, userId, contactId, email };
}

test("every page shows the day it was on the artist's own clock", async ({ page }) => {
  const { workspaceId, userId, contactId, email } = await artistInLosAngeles(page);
  const trackId = await insert(
    "insert into track (workspace_id, title) values ($1, 'Night Drive')",
    [workspaceId],
  );
  // Without an email account, the people step offers nobody by email.
  const accountId = await insert(
    `insert into channel_account (workspace_id, label, from_name, from_email, smtp_host, smtp_port,
       smtp_security, smtp_username, credentials_encrypted)
     values ($1, 'Studio', 'Nova Lights', 'nova@example.com', 'smtp.example.com', 587, 'starttls',
       'nova@example.com', 'not-used-by-this-spec')`,
    [workspaceId],
  );
  const campaign = (name: string) =>
    insert(
      `insert into campaign (workspace_id, track_id, channel_account_id, name, link_expiry_days,
         created_at)
       values ($1, $2, $3, $4, 30, $5)`,
      [workspaceId, trackId, accountId, name, EVENING],
    );
  const sentId = await campaign("Night Drive promo");
  const nextId = await campaign("Night Drive again");
  const recipientId = await insert(
    `insert into campaign_recipient (workspace_id, campaign_id, contact_id, channel,
       display_name_snapshot) values ($1, $2, $3, 'email', 'Mara Example')`,
    [workspaceId, sentId, contactId],
  );
  await insert(
    `insert into message (workspace_id, campaign_recipient_id, to_address, subject, body, state,
       approved_at, queued_at, sent_at, attempts)
     values ($1, $2, $3, 'Night Drive', 'Hi', 'sent', $4, $4, $4, 1)`,
    [workspaceId, recipientId, email, EVENING],
  );
  await insert(
    `insert into listen_link (workspace_id, campaign_recipient_id, first_viewed_at, sessions)
     values ($1, $2, $3, 1)`,
    [workspaceId, recipientId, EVENING],
  );
  await insert(
    `insert into support_ticket (workspace_id, user_id, message, created_at)
     values ($1, $2, 'The page froze', $3)`,
    [workspaceId, userId, EVENING],
  );

  const showsTheirDay = async (path: string, times: number) => {
    await page.goto(path);
    const main = page.getByRole("main");
    await expect(main.getByText(THEIR_DAY).filter({ visible: true })).toHaveCount(times);
    await expect(main).not.toContainText(NEXT_DAY);
  };
  // Sent and opened, side by side on one card.
  await showsTheirDay("/sent", 2);
  await showsTheirDay("/contacts", 1);
  await showsTheirDay(`/contacts/${contactId}`, 1);
  // The person, and the last campaign with them.
  await showsTheirDay("/contacts/lists/view?name=club%20djs", 2);
  await showsTheirDay("/campaigns", 2);
  // "Already got this track on …"
  await showsTheirDay(`/campaigns/${nextId}/recipients`, 1);
  await showsTheirDay("/help/report", 1);
  const sheet = await page.request.get(`/api/campaigns/${sentId}/report`);
  expect(await sheet.text()).toContain('"2026-03-09 22:30"');

  await query("update contact set email_bounced_at = $2 where id = $1", [contactId, EVENING]);
  await showsTheirDay(`/contacts/${contactId}`, 2);
});

test("the last day of a catalog page ends at midnight on the artist's own clock", async ({
  page,
}) => {
  const { workspaceId, contactId } = await artistInLosAngeles(page);
  await query(
    "insert into workspace_plan_grant (workspace_id, plan, note) values ($1, 'max', 'Beta tester')",
    [workspaceId],
  );
  const trackId = await insert(
    "insert into track (workspace_id, title) values ($1, 'Night Drive')",
    [workspaceId],
  );
  await insert(
    `insert into track_audio
       (workspace_id, track_id, storage_key, original_name, content_type, size_bytes)
     values ($1, $2, $3, 'a.mp3', 'audio/mpeg', 1000)`,
    [workspaceId, trackId, `${workspaceId}/${trackId}.mp3`],
  );
  await query("insert into catalog (workspace_id) values ($1)", [workspaceId]);
  await query("insert into catalog_track (workspace_id, track_id, position) values ($1, $2, 1)", [
    workspaceId,
    trackId,
  ]);
  await page.goto(`/contacts/${contactId}`);
  await openDisclosure(page, "Catalog");
  await page.getByLabel("Last day (optional)").fill("2030-07-04");
  await page.getByRole("button", { name: "Save date" }).click();
  await expect(page.getByText("Open until Jul 4, 2030.")).toBeVisible();
  const [link] = await query<{ ends_at: Date }>(
    "select ends_at from catalog_link where workspace_id = $1 and contact_id = $2",
    [workspaceId, contactId],
  );
  expect(link?.ends_at.toISOString()).toBe("2030-07-05T06:59:59.999Z");

  // A year typed with two digits: the browser says so, and the date stays.
  await page.getByLabel("Last day (optional)").fill("0026-07-04");
  await page.getByRole("button", { name: "Save date" }).click();
  await page.reload();
  await expect(page.getByText("Open until Jul 4, 2030.")).toBeAttached();
  await openDisclosure(page, "Catalog");
  await expect(page.getByLabel("Last day (optional)")).toHaveValue("2030-07-04");
});
