import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import { generateListenToken } from "@/server/crypto/tokens";
import { E2E_DATABASE_URL } from "./config";
import { canReachDatabase, signInAsNewMember } from "./support/member";

test.skip(
  !canReachDatabase,
  "set E2E_DATABASE_URL and E2E_AUTH_SECRET to the external instance's database and secret",
);

// Fictional data only: example.com addresses and made-up names (CLAUDE.md §9).
interface Seeded {
  workspaceId: string;
  token: string;
  email: string;
}

/**
 * A recipient as the send job will leave them: a delivered message and a
 * listening link whose token only the email holds.
 */
async function seedRecipient(options: {
  expired: boolean;
  /** Of the artist who is signed in; a new one otherwise. */
  workspaceId?: string;
  name?: string;
  /** A handle that two people can share, such as a label's. */
  instagram?: string;
}): Promise<Seeded> {
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  const id = randomUUID().slice(0, 8);
  const email = `avery-${id}@example.com`;
  const { token, hash } = generateListenToken();
  try {
    const first = async (sql: string, values: unknown[]) => {
      const { rows } = await pool.query<{ id: string }>(sql, values);
      if (!rows[0]) throw new Error("seed insert returned no row");
      return rows[0].id;
    };
    const workspaceId =
      options.workspaceId ??
      (await first(
        "insert into workspace (name) values ('E2E opt-out workspace') returning id",
        [],
      ));
    await pool.query(
      "insert into artist_profile (workspace_id, display_name) values ($1, $2) on conflict (workspace_id) do update set display_name = excluded.display_name",
      [workspaceId, "Nova Lights"],
    );
    const contactId = await first(
      `insert into contact (workspace_id, name, email, email_normalized, soundcloud_url, soundcloud_url_normalized, instagram_handle)
       values ($1, $4, $2, $2, $3, $3, $5) returning id`,
      [
        workspaceId,
        email,
        `https://soundcloud.com/avery-${id}`,
        options.name ?? "Avery Example",
        options.instagram ?? null,
      ],
    );
    const trackId = await first(
      "insert into track (workspace_id, title) values ($1, 'Night Drive') returning id",
      [workspaceId],
    );
    const campaignId = await first(
      `insert into campaign (workspace_id, track_id, name, link_expiry_days)
       values ($1, $2, 'Promo', 30) returning id`,
      [workspaceId, trackId],
    );
    const recipientId = await first(
      `insert into campaign_recipient (workspace_id, campaign_id, contact_id, channel, display_name_snapshot)
       values ($1, $2, $3, 'email', 'Avery') returning id`,
      [workspaceId, campaignId, contactId],
    );
    await pool.query(
      `insert into message (workspace_id, campaign_recipient_id, to_address, body, state, sent_at)
       values ($1, $2, $3, 'Hi Avery', 'sent', now())`,
      [workspaceId, recipientId, email],
    );
    await pool.query(
      `with link as (
         insert into listen_link (workspace_id, campaign_recipient_id, token_issued_at, expires_at)
         values ($1, $2, now(), now() + $4::interval) returning id
       )
       insert into listen_link_token (workspace_id, listen_link_id, token_hash, issued_at)
       select $1, id, $3, now() from link`,
      [workspaceId, recipientId, hash, options.expired ? "-1 day" : "30 days"],
    );
    return { workspaceId, token, email };
  } finally {
    await pool.end();
  }
}

async function suppressionRows(workspaceId: string) {
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    const { rows } = await pool.query<{ channel: string; source: string; value: string }>(
      `select channel, source, value_encrypted as value from suppression
       where workspace_id = $1 order by channel`,
      [workspaceId],
    );
    return rows;
  } finally {
    await pool.end();
  }
}

test("the privacy notice says what a deleted contact leaves behind, also under the artist's own text", async ({
  page,
}) => {
  const { workspaceId, token } = await seedRecipient({ expired: false });
  const kept = page.getByText("LinkTrack keeps protected codes of the addresses");
  await page.goto(`/l/${token}/privacy`);
  await expect(kept).toBeVisible();

  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    await pool.query("update workspace set privacy_notice = 'Written by Nova.' where id = $1", [
      workspaceId,
    ]);
  } finally {
    await pool.end();
  }
  await page.reload();
  await expect(page.getByText("Written by Nova.")).toBeVisible();
  await expect(kept).toBeVisible();
});

test("a recipient opts out from the confirmation page linked in the email", async ({ page }) => {
  const { workspaceId, token, email } = await seedRecipient({ expired: false });

  await page.goto(`/l/${token}/opt-out`);
  await expect(
    page.getByRole("heading", { name: "Stop receiving messages from Nova Lights?" }),
  ).toBeVisible();
  // Opening the page changes nothing: link scanners open every URL.
  expect(await suppressionRows(workspaceId)).toEqual([]);
  // No personal data of the recipient in the page.
  expect(await page.content()).not.toContain(email);

  await page.getByRole("button", { name: "Stop messages" }).click();
  const done = page.getByRole("heading", { name: "You will not receive more messages" });
  await expect(done).toBeVisible();
  await expect(done).toBeFocused();

  const rows = await suppressionRows(workspaceId);
  expect(rows.map(({ channel, source }) => ({ channel, source }))).toEqual([
    { channel: "email", source: "listening_page" },
    { channel: "soundcloud", source: "listening_page" },
  ]);
  for (const row of rows) expect(row.value).not.toContain("avery");
});

test("a press before the page's scripts are there opts out as well", async ({ page }) => {
  const { workspaceId, token } = await seedRecipient({ expired: false });
  // As on a slow phone: the page is there, and its scripts are still on the way.
  await page.route(/\/_next\/static\/.*\.js/, () => {});
  await page.goto(`/l/${token}/opt-out`, { waitUntil: "commit" });
  const answer = page.waitForResponse((response) => response.request().method() === "POST");
  await page.getByRole("button", { name: "Stop messages" }).click();
  expect((await answer).status()).toBe(200);
  await expect(
    page.getByRole("heading", { name: "You will not receive more messages" }),
  ).toBeVisible();
  expect((await suppressionRows(workspaceId)).map(({ channel }) => channel)).toEqual([
    "email",
    "soundcloud",
  ]);
});

test("an opt-out shows to the artist and to the person", async ({ page, browser, baseURL }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const { token } = await seedRecipient({ expired: false, workspaceId });
  await page.goto("/contacts");
  const person = page.getByRole("link", { name: "Avery Example" }).filter({ visible: true });
  await expect(person).toBeVisible();
  await expect(page.getByText("Opted out", { exact: true })).toHaveCount(0);

  // The person opts out, goes back, and their page says so.
  const visitor = await browser.newContext({ baseURL });
  const theirs = await visitor.newPage();
  await theirs.goto(`/l/${token}`);
  await theirs.getByRole("link", { name: "Do not contact me again" }).click();
  await theirs.getByRole("button", { name: "Stop messages" }).click();
  await theirs.getByRole("link", { name: "Back to the page" }).click();
  await expect(theirs.getByText("You asked not to be contacted by Nova Lights.")).toBeVisible();
  await expect(theirs.getByRole("link", { name: "Do not contact me again" })).toHaveCount(0);
  await visitor.close();

  await page.reload();
  await expect(
    page.getByText("Opted out", { exact: true }).filter({ visible: true }),
  ).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("list.png") });
  await person.click();
  await expect(page.getByText(/^They asked not to get messages on /)).toBeVisible();
  await expect(
    page.getByText("Opted out", { exact: true }).filter({ visible: true }),
  ).toBeVisible();
  await expect(page.getByText("on the guest list..")).toHaveCount(0);
  await page.getByText("Activity", { exact: true }).click();
  await expect(
    page
      .getByRole("list", { name: "Activity" })
      .getByText("Asked not to get messages", { exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("contact.png"), fullPage: true });
});

test("someone who shares an address with a person who opted out is blocked, not told so", async ({
  page,
  browser,
  baseURL,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const instagram = `label.${randomUUID().slice(0, 8)}`;
  const first = await seedRecipient({ expired: false, workspaceId, instagram });
  const second = await seedRecipient({
    expired: false,
    workspaceId,
    instagram,
    name: "Mara Example",
  });

  const visitor = await browser.newContext({ baseURL });
  const theirs = await visitor.newPage();
  await theirs.goto(`/l/${first.token}/opt-out`);
  await theirs.getByRole("button", { name: "Stop messages" }).click();
  await expect(
    theirs.getByRole("heading", { name: "You will not receive more messages" }),
  ).toBeVisible();
  // The other person's page stays as it was.
  await theirs.goto(`/l/${second.token}`);
  await expect(theirs.getByRole("link", { name: "Do not contact me again" })).toBeVisible();
  await expect(theirs.getByText(/^You asked not to be contacted/)).toHaveCount(0);
  await visitor.close();

  await page.goto("/contacts");
  const sharedBadge = page
    .getByText("Shared address opted out", { exact: true })
    .filter({ visible: true });
  await expect(sharedBadge).toHaveCount(1);
  await expect(page.getByText("Opted out", { exact: true }).filter({ visible: true })).toHaveCount(
    1,
  );
  await page.getByRole("link", { name: "Mara Example" }).filter({ visible: true }).click();
  await expect(
    page.getByText(
      "Someone with the same address or handle opted out, so LinkTrack won’t send to them.",
    ),
  ).toBeVisible();
  await expect(sharedBadge).toBeVisible();
  await expect(page.getByText(/^They asked not to get messages on /)).toHaveCount(0);
  await expect(page.getByText("on the guest list..")).toHaveCount(0);
});

test("an expired link still opts out, and looks like an unknown one", async ({ page }) => {
  const { workspaceId, token } = await seedRecipient({ expired: true });
  const generic = page.getByRole("heading", {
    name: "Stop receiving messages from this sender?",
  });

  // Mail clients without one-click open the List-Unsubscribe URL in a browser.
  await page.goto(`/l/${token}/unsubscribe`);
  await expect(page).toHaveURL(new RegExp(`/l/${token}/opt-out$`));
  await expect(generic).toBeVisible();
  await page.getByRole("button", { name: "Stop messages" }).click();
  await expect(
    page.getByRole("heading", { name: "You will not receive more messages" }),
  ).toBeVisible();
  expect((await suppressionRows(workspaceId)).map((row) => row.source)).toEqual([
    "listening_page",
    "listening_page",
  ]);

  await page.goto(`/l/${generateListenToken().token}/opt-out`);
  await expect(generic).toBeVisible();
  await page.getByRole("button", { name: "Stop messages" }).click();
  await expect(
    page.getByRole("heading", { name: "You will not receive more messages" }),
  ).toBeVisible();
});
