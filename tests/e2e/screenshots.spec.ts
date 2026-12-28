import { expect, test, type Locator, type Page } from "@playwright/test";
import { Pool } from "pg";
import { E2E_DATABASE_URL } from "./config";
import { openSettings } from "./support/campaign-settings";
import { giveTracksAudio, query } from "./support/campaign-message";
import { openMessage } from "./support/campaign-review";
import { showFictionalAddress } from "./support/guide-pictures";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { seedContacts } from "./support/contacts";
import { seedListenLink } from "./support/listening";

test.skip(
  process.env.CAPTURE_SCREENSHOTS !== "1",
  "set CAPTURE_SCREENSHOTS=1 to regenerate the README screenshots",
);
test.skip(
  !canReachDatabase || !!process.env.E2E_EXTERNAL_BASE_URL,
  "screenshot capture requires the isolated E2E database and app",
);

const output = "docs/screenshots";

async function seedLibrary(workspaceId: string): Promise<{ trackTitle: string }> {
  const trackTitle = "Harbour Lights";
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    await pool.query(
      `insert into artist_profile (workspace_id, display_name)
       values ($1, 'Nova Lights') on conflict (workspace_id) do update set display_name = excluded.display_name`,
      [workspaceId],
    );
    await pool.query(
      `insert into track (workspace_id, title, version, bpm, genre)
       values ($1, $2, 'Extended Mix', 124, 'Melodic house')`,
      [workspaceId, trackTitle],
    );
    await pool.query(
      `insert into channel_account (workspace_id, label, from_name, from_email, smtp_host,
         smtp_port, smtp_security, smtp_username, credentials_encrypted)
       values ($1, 'Nova Studio', 'Nova Lights', 'nova@example.com', 'smtp.example.com', 587,
         'starttls', 'nova@example.com', 'not-used-by-this-spec')`,
      [workspaceId],
    );
  } finally {
    await pool.end();
  }
  await giveTracksAudio(workspaceId);
  await seedContacts(workspaceId, [
    { name: "Mara Example", email: "mara@example.com", genres: ["Melodic house"] },
    { name: "Ines Example", email: "ines@example.com", genres: ["Deep house"] },
    { name: "Theo Example", email: "theo@example.com", genres: ["Techno"] },
  ]);
  return { trackTitle };
}

/** Three approved messages that wait to be sent by hand on WhatsApp. */
async function seedByHand(workspaceId: string, trackTitle: string): Promise<void> {
  await query(
    `with person as (
       insert into contact (workspace_id, name, whatsapp_number)
       values ($1, 'Lena Example', '+447700900123'), ($1, 'Kai Example', '+447700900124'),
         ($1, 'Noor Example', '+447700900125')
       returning id, name, whatsapp_number
     ), promo as (
       insert into campaign (workspace_id, track_id, name, link_expiry_days, status,
         subject_template, body_template)
       select $1, id, 'Harbour Lights: friends first', 30, 'active', 'New track',
         'Hi {{first_name}}, a new one for your sets: {{listen_link}}'
       from track where workspace_id = $1 and title = $2 returning id
     ), place as (
       insert into campaign_recipient (workspace_id, campaign_id, contact_id, channel)
       select $1, promo.id, person.id, 'whatsapp' from promo, person returning id, contact_id
     )
     insert into message (workspace_id, campaign_recipient_id, to_address, body, state,
       approved_at, queued_at)
     select $1, place.id, person.whatsapp_number,
       'Hi ' || split_part(person.name, ' ', 1) || ', a new one for your sets: {{listen_link}}',
       'awaiting_manual', now(), now()
     from place join person on person.id = place.contact_id`,
    [workspaceId, trackTitle],
  );
}

async function prepareReview(page: Page, trackTitle: string): Promise<void> {
  await page.getByRole("link", { name: "Campaigns", exact: true }).click();
  await page.getByRole("link", { name: "New campaign" }).click();
  await page.getByLabel("Campaign name").fill("Harbour Lights — DJ promo");
  await page
    .getByLabel("Track", { exact: true })
    .selectOption({ label: `${trackTitle} (Extended Mix)` });
  await openSettings(page);
  await page.getByLabel("Send from").selectOption({ label: "Nova Studio <nova@example.com>" });
  await page.getByLabel("Plays per person").selectOption({ label: "3 plays" });
  await page.getByRole("button", { name: "Next: pick people" }).click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}\/recipients$/);

  await page.getByLabel("Mara Example", { exact: true }).check();
  await page.getByLabel("Ines Example", { exact: true }).check();
  await page.getByRole("button", { name: "Next: write the message" }).click();

  await page
    .getByRole("textbox", { name: "Subject" })
    .fill("A new one for your sets, {{first_name}}");
  await page
    .getByRole("textbox", { name: "Message" })
    .fill("Hi {{first_name}},\n\nI thought this might fit your sets:\n{{listen_link}}\n\n— Nova");
  await page.getByRole("button", { name: "Next: review 2 messages" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Message saved. 2 drafts updated." }),
  ).toBeVisible();
  const mara = await openMessage(page, "Mara Example");
  await mara.getByText("Inbox check:").click();
}

async function settleFonts(page: Page): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
}

async function showSampleData(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Show me sample data" }).click();
  await expect(page.getByRole("region", { name: "You’re looking at sample data" })).toBeVisible();
}

// Scrolls past the sample data notice so the shot shows the screen itself.
async function scrollToTop(page: Page, target: Locator, offset: number): Promise<void> {
  const box = await target.boundingBox();
  if (box) await page.evaluate((y) => window.scrollBy(0, y), box.y - offset);
}

const phoneOptions = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  reducedMotion: "reduce",
} as const;

test("capture fictional desktop and phone README screenshots", async ({ browser, page }) => {
  await page.setViewportSize({ width: 1440, height: 640 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signInAsNewMember(page, { ownWorkspace: true });
  await showSampleData(page);
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "Latest activity" })).toBeVisible();
  await settleFonts(page);
  await scrollToTop(page, page.getByRole("list", { name: "Your numbers" }), 88);
  await page.screenshot({ path: `${output}/home-desktop.png` });

  const phone = await browser.newPage(phoneOptions);
  try {
    await signInAsNewMember(phone, { ownWorkspace: true });
    await showSampleData(phone);
    await phone.goto("/sent");
    await expect(phone.getByRole("article").first()).toBeVisible();
    await settleFonts(phone);
    await scrollToTop(phone, phone.getByRole("heading", { level: 1 }), 88);
    await phone.screenshot({ path: `${output}/sent-phone.png` });
  } finally {
    await phone.close();
  }

  const reviewer = await browser.newPage(phoneOptions);
  try {
    const { workspaceId } = await signInAsNewMember(reviewer, { ownWorkspace: true });
    const { trackTitle } = await seedLibrary(workspaceId);
    await reviewer.reload();
    await prepareReview(reviewer, trackTitle);
    await reviewer.getByText("Inbox check:").first().scrollIntoViewIfNeeded();
    await settleFonts(reviewer);
    await showFictionalAddress(reviewer);
    await reviewer.screenshot({ path: `${output}/review-phone.png` });

    await seedByHand(workspaceId, trackTitle);
    await reviewer.goto("/sent/queue");
    await expect(reviewer.getByRole("article").first()).toBeVisible();
    await settleFonts(reviewer);
    await showFictionalAddress(reviewer);
    await reviewer.screenshot({ path: `${output}/by-hand-phone.png` });
  } finally {
    await reviewer.close();
  }

  const listener = await browser.newPage(phoneOptions);
  try {
    const { token } = await seedListenLink();
    await listener.goto(`/l/${token}`);
    await expect(listener.getByRole("heading", { level: 1 })).toContainText("Night Drive");
    await settleFonts(listener);
    await listener.screenshot({ path: `${output}/listening-phone.png` });
  } finally {
    await listener.close();
  }
});
