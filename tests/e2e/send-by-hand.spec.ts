import { randomBytes } from "node:crypto";
import {
  devices,
  expect,
  test,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";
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

// Fictional people and example.com addresses only (CLAUDE.md §9). SoundCloud
// itself is never loaded: requests to it are answered by the test.

interface Seeded {
  suffix: string;
  trackTitle: string;
  maraProfile: string;
}

/**
 * Mara can be reached by email and on SoundCloud. Theo got the track by email
 * in an earlier campaign. The mail account is written directly; nothing is
 * sent by email here because the worker does not run in this suite.
 */
async function seed(workspaceId: string): Promise<Seeded> {
  const suffix = randomBytes(4).toString("hex");
  const trackTitle = `Tidal Lines ${suffix}`;
  const maraProfile = `https://soundcloud.com/mara-sample-${suffix}`;
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    await pool.query(
      `insert into artist_profile (workspace_id, display_name) values ($1, 'Nova Lights')
       on conflict (workspace_id) do update set display_name = excluded.display_name`,
      [workspaceId],
    );
    const trackRow = await pool.query<{ id: string }>(
      `insert into track (workspace_id, title) values ($1, $2) returning id`,
      [workspaceId, trackTitle],
    );
    const trackId = trackRow.rows[0]?.id;
    await giveTracksAudio(workspaceId);
    await pool.query(
      `insert into channel_account (workspace_id, label, from_name, from_email, smtp_host,
         smtp_port, smtp_security, smtp_username, credentials_encrypted)
       values ($1, $2, 'Nova Lights', 'nova@example.com', 'smtp.example.com', 587, 'starttls',
         'nova@example.com', 'not-used-by-this-spec')`,
      [workspaceId, `Studio ${suffix}`],
    );
    await pool.query(
      `insert into contact (workspace_id, name, email, email_normalized, soundcloud_url,
         soundcloud_url_normalized)
       values ($1, $2, $3, $3, $4, $4)`,
      [workspaceId, `Mara Sample ${suffix}`, `mara-${suffix}@example.com`, maraProfile],
    );
    const theo = await pool.query<{ id: string }>(
      `insert into contact (workspace_id, name, email, email_normalized)
       values ($1, $2, $3, $3) returning id`,
      [workspaceId, `Theo Sample ${suffix}`, `theo-${suffix}@example.com`],
    );
    const earlier = await pool.query<{ id: string }>(
      `insert into campaign (workspace_id, track_id, name, link_expiry_days, status)
       values ($1, $2, $3, 30, 'active') returning id`,
      [workspaceId, trackId, `First push ${suffix}`],
    );
    const recipient = await pool.query<{ id: string }>(
      `insert into campaign_recipient (workspace_id, campaign_id, contact_id, channel)
       values ($1, $2, $3, 'email') returning id`,
      [workspaceId, earlier.rows[0]?.id, theo.rows[0]?.id],
    );
    await pool.query(
      `insert into message (workspace_id, campaign_recipient_id, to_address, subject, body,
         state, sent_at)
       values ($1, $2, $3, 'Tidal Lines', 'Hi Theo', 'sent', '2026-12-03T10:00:00Z')`,
      [workspaceId, recipient.rows[0]?.id, `theo-${suffix}@example.com`],
    );
  } finally {
    await pool.end();
  }
  return { suffix, trackTitle, maraProfile };
}

async function stateOf(workspaceId: string, name: string, channel: string): Promise<string> {
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    const result = await pool.query<{ state: string }>(
      `select m.state from message m
       join campaign_recipient cr on cr.workspace_id = m.workspace_id
         and cr.id = m.campaign_recipient_id
       join contact c on c.workspace_id = cr.workspace_id and c.id = cr.contact_id
       join campaign cp on cp.workspace_id = cr.workspace_id and cp.id = cr.campaign_id
       where m.workspace_id = $1 and c.name = $2 and cr.channel = $3
         and cp.name like 'Promo %'`,
      [workspaceId, name, channel],
    );
    return result.rows[0]?.state ?? "missing";
  } finally {
    await pool.end();
  }
}

/** Each person's WhatsApp message, waiting to be sent by hand, in the order of `names`. */
async function seedWaiting(
  pool: Pool,
  workspaceId: string,
  trackTitle: string,
  names: readonly string[],
): Promise<void> {
  for (const [index, name] of names.entries()) {
    await pool.query(
      `with person as (
         insert into contact (workspace_id, name, whatsapp_number)
         values ($1, $3, $4) returning id
       ), promo as (
         insert into campaign (workspace_id, track_id, name, link_expiry_days, status,
           subject_template, body_template)
         select $1, id, 'Promo ' || $3, 30, 'active', 'New track',
           'Hi {{first_name}}: {{listen_link}}'
         from track where workspace_id = $1 and title = $2 returning id
       ), place as (
         insert into campaign_recipient (workspace_id, campaign_id, contact_id, channel)
         select $1, promo.id, person.id, 'whatsapp' from promo, person returning id
       )
       insert into message (workspace_id, campaign_recipient_id, to_address, body, state,
         approved_at, queued_at)
       select $1, id, $4, 'Hi, listen here: {{listen_link}}', 'awaiting_manual',
         now() - interval '1 day', now() - interval '1 day' + $5 * interval '1 minute'
       from place`,
      [workspaceId, trackTitle, name, `+44770090012${index}`, index],
    );
  }
}

/**
 * Whether the phone has the app of a chat. With it, the phone takes the address
 * and the page stays: an answer without a page does the same here. Without it,
 * the chat's website opens in this tab. The real sites are never loaded.
 */
async function answerChats(
  phone: BrowserContext,
  hasApp: () => boolean,
  delay: () => number = () => 0,
): Promise<string[]> {
  const asked: string[] = [];
  await phone.route(/^https:\/\/(wa\.me|ig\.me|www\.instagram\.com)\//, async (route) => {
    asked.push(route.request().url());
    await new Promise((resolve) => setTimeout(resolve, delay()));
    return hasApp()
      ? route.fulfill({ status: 204 })
      : route.fulfill({ status: 200, contentType: "text/html", body: "<title>Chat</title>" });
  });
  return asked;
}

/** The app covers the browser, and the artist comes back to it. */
async function backFromApp(page: Page): Promise<void> {
  await page.evaluate(() => {
    for (const state of ["hidden", "visible"]) {
      Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    }
  });
}

/** Stops the page's clock, also after a load, so that a slow machine is fast enough too. */
const stopClock = (page: Page) =>
  page.evaluate(() => window.sessionStorage.setItem("e2e-now", String(Date.now())));

/** Lets it run again, until the pause of a second is over. */
async function passPause(page: Page): Promise<void> {
  await page.evaluate(() => window.sessionStorage.removeItem("e2e-now"));
  await page.waitForTimeout(1100);
}

/** The panel with what an artist rarely needs; one press inside closes it again. */
async function more(item: Locator, button: string | RegExp): Promise<Locator> {
  await item.getByRole("button", { name: "More" }).click();
  return item.getByRole("group", { name: "More" }).getByRole("button", { name: button });
}

test("an artist sends one contact the track by email and by hand on SoundCloud", async ({
  page,
  context,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const { suffix, trackTitle, maraProfile } = await seed(workspaceId);
  const mara = `Mara Sample ${suffix}`;
  const theo = `Theo Sample ${suffix}`;

  await page.goto("/campaigns/new");
  await page.getByLabel("Campaign name").fill(`Promo ${suffix}`);
  await page.getByLabel("Track", { exact: true }).selectOption({ label: `${trackTitle}` });
  await openSettings(page);
  await page.getByLabel("Send from").selectOption({ label: `Studio ${suffix} <nova@example.com>` });
  await page.getByRole("button", { name: "Next: pick people" }).click();
  await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}\/recipients$/);

  // Recipients: one contact on two channels; a warning that never blocks.
  await page.getByLabel("Search").fill(suffix);
  await expect(page.getByText("Already got this track on Dec 3, 2026")).toBeVisible();
  await page.getByLabel(theo, { exact: true }).check();
  await page.getByLabel(mara, { exact: true }).check();
  await expect(page.getByLabel(mara, { exact: true })).toHaveAccessibleDescription("Email");
  // The other ways say who sends: LinkTrack, or the artist.
  const ways = page.getByRole("group", { name: `How ${mara} gets it` });
  await expect(ways.getByLabel(`Email for ${mara}`)).toBeChecked();
  await expect(ways.getByLabel(`Email for ${mara}`)).toHaveAccessibleDescription(
    /^LinkTrack sends it for you/,
  );
  await expect(ways.getByLabel(`SoundCloud for ${mara}`)).toHaveAccessibleDescription(
    /^You send it by hand/,
  );
  await ways.getByLabel(`SoundCloud for ${mara}`).check();
  await expect(page.getByText("Email · SoundCloud, by hand")).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("picker-groups.png") });
  await page.getByRole("button", { name: "Add 2 and pick more" }).click();
  await expect(page.getByRole("status").filter({ hasText: "3 messages added." })).toBeVisible();
  await expect(page.getByRole("heading", { name: "In this campaign (3)" })).toBeVisible();
  // Every channel Mara has is now in the campaign.
  await expect(page.getByLabel(mara, { exact: true })).toBeDisabled();

  await page.getByRole("button", { name: "Next: write the message" }).click();
  await page.getByRole("button", { name: "Next: review 3 messages" }).click();
  const soundcloudCard = await openMessage(page, `${mara} · SoundCloud`);
  await expect(soundcloudCard).toContainText("/l/••••••••");
  await expect(soundcloudCard).not.toContainText("Subject");
  // Two go by email and one by hand, so the button does not promise to send all.
  await approveAll(page, 3, { byHand: true });

  // Email joins the paced queue (the worker does not run here); SoundCloud waits for the artist.
  await expect(
    page.getByRole("article", { name: `${mara} · Email` }).getByText("Waiting to send", {
      exact: true,
    }),
  ).toBeVisible();
  const byHand = page.getByRole("region", { name: "Send by hand" });
  await expect(byHand).toContainText(
    "1 SoundCloud message: you send it yourself. LinkTrack gets it ready.",
  );
  expect(await stateOf(workspaceId, mara, "email")).toBe("queued");
  expect(await stateOf(workspaceId, mara, "soundcloud")).toBe("awaiting_manual");

  await page.goto("/dashboard");
  await expect(page.getByRole("region", { name: "Send by hand" })).toContainText(
    "1 SoundCloud message: you send it yourself.",
  );
  await page.getByRole("link", { name: "Open the list" }).click();
  await expect(page).toHaveURL(/\/sent\/queue$/);

  // On a phone the list fits the screen.
  await page.setViewportSize({ width: 390, height: 844 });
  const item = page.getByRole("article", { name: mara });
  await expect(item).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  // What to press is there without scrolling, for a first visit with the explanation too.
  await expect(page.getByText(/SoundCloud doesn’t let an app send/)).toBeVisible();
  for (const name of [/Copy & open SoundCloud/, "Mark as sent", "More"]) {
    await expect(item.getByRole("button", { name })).toBeInViewport({ ratio: 1 });
  }
  await page.screenshot({ path: test.info().outputPath("send-by-hand-phone.png"), fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });

  // Marking as sent before copying is refused: what goes out must carry the link.
  await page.keyboard.press("s");
  await expect(item).toContainText("Copy the message first");

  // Without a clipboard, the text is shown selected to copy by hand.
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
  });
  await page.keyboard.press("c");
  const copied = item.getByLabel("The message to send, with their private link");
  await expect(copied).toBeFocused();
  await expect(copied).toHaveValue(/\/l\/[A-Za-z0-9_-]{22}\n/);
  await expect(item).toContainText("Copying didn't work here.");

  // With the clipboard, C copies and opens their profile in a new tab
  // (answered locally), and Mark as sent waits for Enter on the way back.
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await context.route("https://soundcloud.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "<title>Profile</title>" }),
  );
  const opened: string[] = [];
  context.on("page", (tab) => opened.push(tab.url()));
  await page.reload();
  await expect(item).toContainText("You copied this before.");
  await item.getByRole("button", { name: "More" }).click();
  await expect(item.getByRole("link", { name: /Open SoundCloud profile/ })).toHaveAttribute(
    "href",
    maraProfile,
  );
  await page.keyboard.press("Escape");
  // The reloaded page shows before its keys work: a press that early is
  // lost, so press until one lands. Each copy only gives a fresh link.
  await expect(async () => {
    await page.keyboard.press("c");
    await expect(item).toContainText("Copied, and their SoundCloud profile opened in a new tab.", {
      timeout: 1_000,
    });
  }).toPass();
  await expect.poll(() => opened.length).toBe(1);
  const popup = context.pages().find((tab) => tab !== page);
  await popup?.waitForLoadState();
  expect(popup?.url()).toBe(maraProfile);
  await popup?.close();
  const clipboard = await page.evaluate(() => navigator.clipboard.readText());
  expect(clipboard).toMatch(/\/l\/[A-Za-z0-9_-]{22}\n/);
  expect(clipboard).toMatch(/Not for you\? Let me know here:\n.*\/l\/[A-Za-z0-9_-]{22}\/opt-out/);
  await expect(
    page.getByRole("status").filter({ hasText: `Message for ${mara} copied.` }),
  ).toBeAttached();
  await expect(item.getByRole("button", { name: "Mark as sent" })).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(page.getByText("All done. Nothing left to send by hand.")).toBeVisible();
  expect(await page.evaluate(() => document.activeElement?.textContent ?? "")).toContain(
    "All done.",
  );
  await expect(
    page.getByRole("status").filter({ hasText: `${mara} marked as sent.` }),
  ).toBeAttached();
  expect(await stateOf(workspaceId, mara, "soundcloud")).toBe("sent");
});

test("an artist sends a track by hand on Instagram, through the profile on a computer and the chat on a phone", async ({
  page,
  context,
  browser,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const { suffix, trackTitle } = await seed(workspaceId);
  const kai = `Kai Sample ${suffix}`;
  const handle = `kai.sample_${suffix}`;
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    await pool.query(
      `insert into contact (workspace_id, name, instagram_handle) values ($1, $2, $3)`,
      [workspaceId, kai, handle],
    );
  } finally {
    await pool.end();
  }

  await page.goto("/campaigns/new");
  await page.getByLabel("Campaign name").fill(`Promo ${suffix}`);
  await page.getByLabel("Track", { exact: true }).selectOption({ label: `${trackTitle}` });
  await openSettings(page);
  await page.getByLabel("Send from").selectOption({ label: `Studio ${suffix} <nova@example.com>` });
  await page.getByRole("button", { name: "Next: pick people" }).click();

  // A contact with only an Instagram handle is offered on Instagram.
  await page.setViewportSize({ width: 360, height: 800 });
  await page.getByLabel("Search").fill(`Kai Sample ${suffix}`);
  await page.getByLabel(kai, { exact: true }).check();
  await expect(page.getByLabel(kai, { exact: true })).toHaveAccessibleDescription(
    "Instagram, by hand",
  );
  await expect(page.getByRole("group", { name: `How ${kai} gets it` })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ path: test.info().outputPath("instagram-picker-phone.png") });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole("button", { name: "Add 1 and pick more" }).click();
  await expect(page.getByRole("status").filter({ hasText: "1 message added." })).toBeVisible();
  await expect(
    page.getByRole("listitem").filter({ hasText: handle }).getByText("By hand", { exact: true }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Next: write the message" }).click();
  await page.getByRole("button", { name: "Next: review the message" }).click();
  const card = await openMessage(page, `${kai} · Instagram`);
  await expect(card.getByText("By hand", { exact: true })).toBeVisible();
  await expect(card).toContainText("/l/••••••••");
  await expect(card).not.toContainText("Subject");
  await expect(card.getByRole("button", { name: `Approve the message to ${kai}` })).toHaveText(
    "Approve",
  );
  await approveAll(page, 1, { byHand: true });
  expect(await stateOf(workspaceId, kai, "instagram")).toBe("awaiting_manual");

  // On a phone, the chat link opens the Instagram app.
  const chat = `https://ig.me/m/${handle}`;
  const profile = `https://www.instagram.com/${handle}/`;
  const phone = await browser.newContext({
    ...devices["iPhone 15"],
    baseURL: new URL(page.url()).origin,
    storageState: await context.storageState(),
  });
  const phonePage = await phone.newPage();
  await phonePage.goto("/sent/queue");
  const phoneItem = phonePage.getByRole("article", { name: kai });
  await phoneItem.getByRole("button", { name: "More" }).click();
  await expect(phoneItem.getByRole("link", { name: /Open Instagram chat/ })).toHaveAttribute(
    "href",
    chat,
  );
  await expect(phoneItem.getByRole("link", { name: /Open Instagram profile/ })).toHaveAttribute(
    "href",
    profile,
  );
  await phonePage.screenshot({
    path: test.info().outputPath("instagram-queue-phone.png"),
    fullPage: true,
  });
  await phone.grantPermissions(["clipboard-read", "clipboard-write"]);
  const asked = await answerChats(phone, () => true);
  // An iPhone opens the app only from a tapped link, so copying opens nothing yet.
  await expect(phonePage.getByText(/press Copy message, then the button/)).toBeVisible();
  await phoneItem.getByRole("button", { name: "Copy message" }).click();
  await expect(
    phoneItem.getByText("Copied. Now press “Open Instagram chat”, paste the message"),
  ).toBeVisible();
  const openChat = phoneItem.getByRole("link", { name: /Open Instagram chat/ });
  await expect(openChat).toBeFocused();
  await phonePage.screenshot({ path: test.info().outputPath("instagram-copied-phone.png") });
  expect(phone.pages()).toHaveLength(1);
  await openChat.tap();
  // On a phone the text names the button to come back to, not a key.
  await expect(
    phoneItem.getByText(`Copied. Your Instagram chat with ${kai} is open.`),
  ).toBeVisible();
  await expect(phoneItem.getByText(/press “Mark as sent”/)).toBeVisible();
  await expect(phoneItem.getByText(/press Enter/)).toBeHidden();
  // In the same tab: once the app has the address, no empty tab stays behind.
  await expect.poll(() => asked).toEqual([chat]);
  expect(phone.pages()).toHaveLength(1);
  await expect(phonePage).toHaveURL(/\/sent\/queue$/);
  await phone.close();

  // On a computer, Meta's chat link is not supported, so the profile opens.
  // Instagram itself is never loaded: it is answered here.
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await context.route("https://www.instagram.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "<title>Profile</title>" }),
  );
  await page.goto("/sent/queue");
  await page.setViewportSize({ width: 360, height: 800 });
  const item = page.getByRole("article", { name: kai });
  await item.getByRole("button", { name: "More" }).click();
  await expect(item.getByRole("link", { name: /Open Instagram chat/ })).toHaveCount(0);
  await expect(item.getByRole("link", { name: /Open Instagram profile/ })).toHaveAttribute(
    "href",
    profile,
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await item.getByRole("button", { name: /Copy & open Instagram/ }).click();
  await expect(item).toContainText("Copied, and their Instagram profile opened in a new tab.");
  await expect.poll(() => context.pages().length).toBe(2);
  const popup = context.pages().find((tab) => tab !== page);
  await popup?.waitForLoadState();
  expect(popup?.url()).toBe(profile);
  await popup?.close();
  const clipboard = await page.evaluate(() => navigator.clipboard.readText());
  expect(clipboard).toMatch(/\/l\/[A-Za-z0-9_-]{22}\n/);
  expect(clipboard).toMatch(/\/l\/[A-Za-z0-9_-]{22}\/opt-out/);
  await expect(item.getByRole("button", { name: "Mark as sent" })).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(page.getByText("All done. Nothing left to send by hand.")).toBeVisible();
  expect(await stateOf(workspaceId, kai, "instagram")).toBe("sent");
});

test("an artist sends a track by hand on WhatsApp, and the chat link never carries the message", async ({
  page,
  context,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const { suffix, trackTitle } = await seed(workspaceId);
  const lena = `Lena Sample ${suffix}`;
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    await pool.query(
      `insert into contact (workspace_id, name, whatsapp_number) values ($1, $2, '+447700900123')`,
      [workspaceId, lena],
    );
  } finally {
    await pool.end();
  }

  await page.goto("/campaigns/new");
  await page.getByLabel("Campaign name").fill(`Promo ${suffix}`);
  await page.getByLabel("Track", { exact: true }).selectOption({ label: `${trackTitle}` });
  await openSettings(page);
  await page.getByLabel("Send from").selectOption({ label: `Studio ${suffix} <nova@example.com>` });
  await page.getByRole("button", { name: "Next: pick people" }).click();
  await page.getByLabel("Search").fill(lena);
  await page.getByLabel(lena, { exact: true }).check();
  await expect(page.getByLabel(lena, { exact: true })).toHaveAccessibleDescription(
    "WhatsApp, by hand",
  );
  await page.getByRole("button", { name: "Add 1 and pick more" }).click();
  await expect(page.getByRole("status").filter({ hasText: "1 message added." })).toBeVisible();
  await page.getByRole("button", { name: "Next: write the message" }).click();
  await page.getByRole("button", { name: "Next: review the message" }).click();
  await openMessage(page, `${lena} · WhatsApp`);
  await approveAll(page, 1, { byHand: true });
  expect(await stateOf(workspaceId, lena, "whatsapp")).toBe("awaiting_manual");

  // WhatsApp itself is never loaded: the chat link is answered here.
  const chat = "https://wa.me/447700900123";
  const asked: string[] = [];
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await context.route("https://wa.me/**", (route) => {
    asked.push(route.request().url());
    return route.fulfill({ status: 200, contentType: "text/html", body: "<title>Chat</title>" });
  });
  await page.goto("/sent/queue");
  await page.setViewportSize({ width: 360, height: 800 });
  const item = page.getByRole("article", { name: lena });
  await item.getByRole("button", { name: "More" }).click();
  await expect(item.getByRole("link", { name: /Open WhatsApp chat/ })).toHaveAttribute(
    "href",
    chat,
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ path: test.info().outputPath("whatsapp-queue-phone.png") });

  await item.getByRole("button", { name: /Copy & open WhatsApp/ }).click();
  await expect(item).toContainText("Copied, and your WhatsApp chat with them opened.");
  await expect.poll(() => asked).toEqual([chat]);
  // On a computer the chat is a tab next to this one, and nothing asks about it.
  await backFromApp(page);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await context
    .pages()
    .find((tab) => tab !== page)
    ?.close();
  const clipboard = await page.evaluate(() => navigator.clipboard.readText());
  expect(clipboard).toMatch(/\/l\/[A-Za-z0-9_-]{22}\n/);
  await expect(item.getByRole("button", { name: "Mark as sent" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText("All done. Nothing left to send by hand.")).toBeVisible();
  expect(await stateOf(workspaceId, lena, "whatsapp")).toBe("sent");
});

test("an artist without a connected email makes a campaign and sends it by hand", async ({
  page,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const suffix = randomBytes(4).toString("hex");
  const kai = `Kai Sample ${suffix}`;
  const lena = `Lena Sample ${suffix}`;
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    await pool.query(`insert into track (workspace_id, title) values ($1, 'Tidal Lines')`, [
      workspaceId,
    ]);
    await giveTracksAudio(workspaceId);
    await pool.query(
      `insert into contact (workspace_id, name, email, email_normalized, instagram_handle)
       values ($1, $2, $3, $3, $4), ($1, $5, $6, $6, null)`,
      [
        workspaceId,
        kai,
        `kai-${suffix}@example.com`,
        `kai.sample_${suffix}`,
        lena,
        `lena-${suffix}@example.com`,
      ],
    );
  } finally {
    await pool.end();
  }

  await page.goto("/campaigns/new");
  await expect(page.getByLabel("Send from")).toHaveCount(0);
  await expect(page.getByText("Your email is not connected yet.")).toBeVisible();
  await page.getByLabel("Campaign name").fill(`Promo ${suffix}`);
  await page.getByRole("button", { name: "Next: pick people" }).click();

  // Email is off with the reason, and Instagram is ticked instead.
  await expect(page.getByText("you can send by hand only")).toBeVisible();
  await expect(page.getByLabel(lena, { exact: true })).toBeDisabled();
  await expect(page.getByText("Connect your email to send to them")).toBeVisible();
  await page.getByLabel(kai, { exact: true }).check();
  await expect(page.getByLabel(`Instagram for ${kai}`)).toBeChecked();
  await expect(page.getByLabel(`Email (not connected yet) for ${kai}`)).toBeDisabled();
  await page.setViewportSize({ width: 360, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ path: test.info().outputPath("no-email-picker.png"), fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole("button", { name: "Next: write the message" }).click();
  // Nobody gets an email, so nothing here is about emails.
  await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Subject" })).toHaveCount(0);
  await expect(page.getByText(/Inbox check|Gmail/)).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("no-email-message.png"), fullPage: true });
  await page.getByRole("button", { name: "Next: review the message" }).click();
  await openMessage(page, `${kai} · Instagram`);
  await page.screenshot({ path: test.info().outputPath("no-email-review.png"), fullPage: true });
  await approveAll(page, 1, { byHand: true });
  // Nothing is on its way by itself: it waits for the artist.
  await expect(page.getByText("Waiting for you to send", { exact: true }).first()).toBeVisible();
  expect(await stateOf(workspaceId, kai, "instagram")).toBe("awaiting_manual");
  // Home leads to the waiting message, and the checklist has no next step beside it.
  await page.goto("/dashboard");
  const checklist = page.getByRole("region", { name: "Send your first track" });
  await expect(checklist).toBeVisible();
  await expect(checklist.locator('[aria-current="step"]')).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Open the list" })).toBeVisible();
  await page.goto("/sent/queue");
  await expect(page.getByRole("article", { name: kai })).toBeVisible();

  // Email connected while New campaign is open: the form then asks which account.
  await page.goto("/campaigns/new");
  await page.getByLabel("Campaign name").fill(`Second ${suffix}`);
  const later = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    await later.query(
      `insert into channel_account (workspace_id, label, from_name, from_email, smtp_host,
         smtp_port, smtp_security, smtp_username, credentials_encrypted)
       values ($1, 'Studio', 'Nova Lights', 'nova@example.com', 'smtp.example.com', 587, 'starttls',
         'nova@example.com', 'not-used-by-this-spec')`,
      [workspaceId],
    );
  } finally {
    await later.end();
  }
  await page.getByRole("button", { name: "Next: pick people" }).click();
  await expect(page.getByLabel("Send from")).toBeVisible();
  await expect(page.getByText("Choose one of the options.")).toBeVisible();
  await expect(page.getByLabel("Campaign name")).toHaveValue(`Second ${suffix}`);
  await page.getByRole("button", { name: "Next: pick people" }).click();
  await expect(page).toHaveURL(/\/recipients/);
  await expect(page.getByLabel(lena, { exact: true })).toBeEnabled();
});

test("an artist sends to several people with one press between two chats", async ({
  page,
  context,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const { suffix, trackTitle } = await seed(workspaceId);
  const names = ["Ana", "Ben", "Cleo", "Dora", "Emil"].map((name) => `${name} Hand ${suffix}`);
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    for (const [index, name] of names.entries()) {
      await pool.query(
        `insert into contact (workspace_id, name, whatsapp_number) values ($1, $2, $3)`,
        [workspaceId, name, `+44770090012${index}`],
      );
    }

    await page.goto("/campaigns/new");
    await page.getByLabel("Campaign name").fill(`Promo ${suffix}`);
    await page.getByLabel("Track", { exact: true }).selectOption({ label: `${trackTitle}` });
    await openSettings(page);
    await page
      .getByLabel("Send from")
      .selectOption({ label: `Studio ${suffix} <nova@example.com>` });
    await page.getByRole("button", { name: "Next: pick people" }).click();
    await page.getByLabel("Search").fill(suffix);
    for (const name of names) await page.getByLabel(name, { exact: true }).check();
    const mara = `Mara Sample ${suffix}`;
    await page.getByLabel(mara, { exact: true }).check();
    await page.getByLabel(`SoundCloud for ${mara}`).check();
    await page.getByLabel(`Email for ${mara}`).uncheck();
    await page.getByRole("button", { name: "Add 6 and pick more" }).click();
    await expect(page.getByRole("status").filter({ hasText: "6 messages added." })).toBeVisible();
    await page.getByRole("button", { name: "Next: write the message" }).click();
    await page.getByRole("button", { name: "Next: review 6 messages" }).click();
    await approveAll(page, 6, { byHand: true });

    // The channels themselves are never loaded.
    const asked: string[] = [];
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await context.route(/^https:\/\/(wa\.me|soundcloud\.com)\//, (route) => {
      asked.push(route.request().url());
      // The other site does not see where the artist came from.
      expect(route.request().headers().referer).toBeUndefined();
      return route.fulfill({ status: 200, contentType: "text/html", body: "<title>Chat</title>" });
    });
    const backFromChat = async () => {
      for (const tab of context.pages()) if (tab !== page) await tab.close();
      await page.bringToFront();
    };
    const clipboard = () => page.evaluate(() => navigator.clipboard.readText());

    await page.goto("/sent/queue");
    const channels = page.getByRole("navigation", { name: "Show one channel" });
    await expect(channels.getByRole("link")).toHaveText(["All", "SoundCloud (1)", "WhatsApp (5)"]);
    await channels.getByRole("link", { name: "WhatsApp (5)" }).click();
    await expect(page.getByText("5 messages to send")).toBeVisible();
    await expect(page.getByRole("list", { name: "Messages to send by hand" })).not.toContainText(
      mara,
    );

    const item = page.getByRole("article");
    const oneMore = page.getByRole("button", { name: "Sent, open the next one" });
    const nameNow = async () => (await item.getByRole("heading").textContent()) ?? "";
    const first = await nameNow();
    // Nothing was copied yet, so nothing can have been sent.
    await expect(oneMore).toHaveCount(0);
    await item.getByRole("button", { name: /Copy & open WhatsApp/ }).click();
    await expect(oneMore).toBeFocused();
    const firstText = await clipboard();
    expect(asked).toHaveLength(1);
    await backFromChat();
    await page.screenshot({ path: test.info().outputPath("one-press.png") });

    // One press: the first is sent, the second is copied with a link of its own and opened.
    await page.keyboard.press("Enter");
    await expect(page.getByText("1 sent, 4 to go")).toBeVisible();
    // A second press by accident marks nobody.
    await page.keyboard.press("Enter");
    await page.keyboard.press("n");
    const second = await nameNow();
    expect(second).not.toBe(first);
    expect(await stateOf(workspaceId, first, "whatsapp")).toBe("sent");
    expect(await stateOf(workspaceId, second, "whatsapp")).toBe("awaiting_manual");
    await expect(oneMore).toBeFocused();
    await expect.poll(() => new Set(asked).size).toBe(2);
    expect(asked).toHaveLength(2);
    const secondText = await clipboard();
    expect(secondText).toMatch(/\/l\/[A-Za-z0-9_-]{22}\n/);
    expect(secondText).not.toBe(firstText);
    await backFromChat();

    // The next person must not be written to since the list was opened: they are passed
    // over, and it says why. The browser stops the tab of the one after them.
    await page.waitForTimeout(1000);
    await page.evaluate(() => {
      window.open = () => null;
    });
    const third =
      (await page.getByText(/^Next: /).textContent())
        ?.replace("Next: ", "")
        .replace(", WhatsApp", "") ?? "";
    await pool.query(
      `update contact set do_not_contact = true where workspace_id = $1 and name = $2`,
      [workspaceId, third],
    );
    await page.keyboard.press("n");
    await expect(page.getByText("2 sent, 2 to go")).toBeVisible();
    const fourth = await nameNow();
    expect([first, second, third]).not.toContain(fourth);
    await expect(
      page.getByRole("button", { name: third }).getByText("This person is marked do not contact"),
    ).toBeVisible();
    expect(await stateOf(workspaceId, second, "whatsapp")).toBe("sent");
    expect(asked).toHaveLength(2);
    // Enter now opens the chat and does not say it is sent.
    await expect(item.getByText(/your browser stopped the new tab/)).toBeVisible();
    await expect(item.getByRole("link", { name: /Open WhatsApp chat/ })).toBeFocused();
    await page.screenshot({ path: test.info().outputPath("tab-stopped.png") });
    await page.keyboard.press("Enter");
    await expect.poll(() => asked.length).toBe(3);
    await expect(oneMore).toBeFocused();
    expect(await stateOf(workspaceId, fourth, "whatsapp")).toBe("awaiting_manual");
    await backFromChat();
    await page.waitForTimeout(1000);
    await page.keyboard.press("Enter");
    await expect(page.getByText("3 sent, 1 to go")).toBeVisible();
    // On the last one the button is "Mark as sent", and a second press waits there too.
    await page.keyboard.press("s");
    await page.waitForTimeout(1000);
    await expect(page.getByText("3 sent, 1 to go")).toBeVisible();

    // The last one has nobody after it who can get a message: the plain button is left.
    const last = await nameNow();
    expect(await stateOf(workspaceId, last, "whatsapp")).toBe("awaiting_manual");
    await item.getByRole("link", { name: /Open WhatsApp chat/ }).click();
    await expect(item.getByRole("button", { name: "Mark as sent" })).toBeFocused();
    await expect(oneMore).toHaveCount(0);
    await backFromChat();
    // Nobody is back this soon: the sent button stays quiet for a second.
    await page.waitForTimeout(1100);
    await page.keyboard.press("Enter");
    await expect(
      page.getByText("WhatsApp is done. 1 message is waiting on other channels."),
    ).toBeVisible();
    await expect(page.getByRole("listitem").filter({ hasText: third })).toContainText(
      "This person is marked do not contact",
    );
    expect(await stateOf(workspaceId, last, "whatsapp")).toBe("sent");
    await page.screenshot({ path: test.info().outputPath("channel-done.png") });

    // Also after a reload, the other channels are still there.
    await page.reload();
    await expect(channels.getByRole("link")).toHaveText(["All", "SoundCloud (1)", "WhatsApp (0)"]);
    await page.getByRole("link", { name: "Show the others" }).click();
    await expect(page.getByRole("article", { name: mara })).toBeVisible();
    await page.setViewportSize({ width: 360, height: 800 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  } finally {
    await pool.end();
  }
});

test("an iPhone opens every chat from a tapped link, an Android phone with the copy", async ({
  page,
  context,
  browser,
}) => {
  // Two phones in a row take a busy machine close to the usual 30 seconds.
  test.slow();
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const { suffix, trackTitle } = await seed(workspaceId);
  const names = ["Ana", "Ben", "Cleo"].map((name) => `${name} Hand ${suffix}`);
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    for (const [index, name] of names.entries()) {
      await pool.query(
        `insert into contact (workspace_id, name, instagram_handle) values ($1, $2, $3)`,
        [workspaceId, name, `hand${index}_${suffix}`],
      );
    }
  } finally {
    await pool.end();
  }
  await page.goto("/campaigns/new");
  await page.getByLabel("Campaign name").fill(`Promo ${suffix}`);
  await page.getByLabel("Track", { exact: true }).selectOption({ label: trackTitle });
  await page.getByRole("button", { name: "Next: pick people" }).click();
  await page.getByLabel("Search").fill(`Hand ${suffix}`);
  for (const name of names) await page.getByLabel(name, { exact: true }).check();
  await page.getByRole("button", { name: "Add 3 and pick more" }).click();
  await expect(page.getByRole("status").filter({ hasText: "3 messages added." })).toBeVisible();
  await page.getByRole("button", { name: "Next: write the message" }).click();
  await page.getByRole("button", { name: "Next: review 3 messages" }).click();
  await approveAll(page, 3, { byHand: true });

  const phoneWith = async (device: "iPhone 15" | "iPhone 15 landscape" | "Pixel 7") => {
    const phone = await browser.newContext({
      ...devices[device],
      baseURL: new URL(page.url()).origin,
      storageState: await context.storageState(),
    });
    await phone.grantPermissions(["clipboard-read", "clipboard-write"]);
    const asked = await answerChats(phone, () => true);
    const phonePage = await phone.newPage();
    await phonePage.goto("/sent/queue");
    return { phone, phonePage, item: phonePage.getByRole("article"), asked };
  };

  const { phone, phonePage, item } = await phoneWith("iPhone 15");
  const openChat = item.getByRole("link", { name: /Open Instagram chat/ });
  const opening = item.getByRole("button", { name: "Opening…" });
  const nameNow = async () => (await item.getByRole("heading").textContent()) ?? "";
  const tapChat = async () => {
    await openChat.tap();
    // The page does not notice the app here, so the sent buttons wait for their limit.
    await expect(opening).toBeVisible();
    await expect(opening).toHaveCount(0, { timeout: 10_000 });
  };
  const first = await nameNow();
  await item.getByRole("button", { name: "Copy message" }).tap();
  await tapChat();
  expect(await stateOf(workspaceId, first, "instagram")).toBe("awaiting_manual");
  const next = item.getByRole("button", { name: "Sent, copy the next one" });
  await expect(item.getByText(/then come back and press “Sent, copy the next one”/)).toBeVisible();
  await next.tap();
  await expect(phonePage.getByText("1 sent, 2 to go")).toBeVisible();
  const second = await nameNow();
  expect(second).not.toBe(first);
  expect(await stateOf(workspaceId, first, "instagram")).toBe("sent");
  // The next chat waits for its own tap, and nobody was marked as sent for it.
  await expect(openChat).toBeVisible();
  await expect(openChat).toBeFocused();
  expect(phone.pages()).toHaveLength(1);
  expect(await stateOf(workspaceId, second, "instagram")).toBe("awaiting_manual");
  expect(
    await phonePage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true);
  await phonePage.screenshot({ path: test.info().outputPath("iphone-next.png") });
  // Skipped, and then somebody else was copied: the clipboard holds that one's link,
  // so going back asks to copy again and never to paste.
  await item.getByRole("button", { name: "Skip" }).tap();
  const third = await nameNow();
  await item.getByRole("button", { name: "Copy message" }).tap();
  await expect(openChat).toBeVisible();
  await item.getByRole("button", { name: "Skip" }).tap();
  expect(await nameNow()).toBe(second);
  await expect(openChat).toHaveCount(0);
  await expect(item.getByText(/Now press/)).toHaveCount(0);
  await expect(item.getByText("You copied this before.")).toBeVisible();
  await phonePage.screenshot({ path: test.info().outputPath("iphone-copied-before.png") });
  await item.getByRole("button", { name: "Copy message" }).tap();
  await tapChat();
  await phone.close();

  // Held sideways the buttons stand in one row: a double tap on the chat must not
  // reach the button that takes the link's place.
  const tablet = await phoneWith("iPhone 15 landscape");
  // Both were copied on the other phone, so copying again is under "More".
  await (await more(tablet.item, "Copy message")).tap();
  const link = tablet.item.getByRole("link", { name: /Open Instagram chat/ });
  const box = await link.boundingBox();
  const at = [(box?.x ?? 0) + 30, (box?.y ?? 0) + (box?.height ?? 0) / 2] as const;
  await tablet.phonePage.mouse.click(...at);
  const mark = tablet.item.getByRole("button", { name: "Opening…" });
  await expect(mark).toBeFocused();
  await tablet.phonePage.mouse.click(...at);
  await expect(tablet.phonePage.getByText(/1 sent/)).toHaveCount(0);
  for (const name of [second, third]) {
    expect(await stateOf(workspaceId, name, "instagram")).toBe("awaiting_manual");
  }
  await tablet.phone.close();

  // Android hands the address over from a page too: one press.
  const android = await phoneWith("Pixel 7");
  await android.item.getByRole("button", { name: "Skip" }).tap();
  await (await more(android.item, /Copy & open Instagram/)).tap();
  await expect.poll(() => android.asked).toEqual([expect.stringMatching(/ig\.me\/m\/hand\d_/)]);
  await expect(android.item.getByRole("button", { name: "Opening…" })).toBeVisible();
  expect(android.phone.pages()).toHaveLength(1);
  await expect(android.phonePage).toHaveURL(/\/sent\/queue$/);
  await android.phone.close();
});

test("a message about a track that came out meanwhile is edited, approved and sent once", async ({
  page,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const { suffix, trackTitle } = await seed(workspaceId);
  const lena = `Lena Sample ${suffix}`;
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  let campaignId: string | undefined;
  try {
    const { rows } = await pool.query<{ campaign_id: string }>(
      `with out_now as (
         update track set status = 'released', released_at = now(), release_day_set_at = now()
          where workspace_id = $1 and title = $2 returning id
       ), person as (
         insert into contact (workspace_id, name, whatsapp_number)
         values ($1, $3, '+447700900123') returning id
       ), promo as (
         insert into campaign (workspace_id, track_id, name, link_expiry_days, status,
           subject_template, body_template)
         select $1, id, 'Promo ' || $4, 30, 'active', 'New track',
           'Hi {{first_name}}: {{listen_link}}'
         from out_now returning id
       ), place as (
         insert into campaign_recipient (workspace_id, campaign_id, contact_id, channel)
         select $1, promo.id, person.id, 'whatsapp' from promo, person returning id, campaign_id
       )
       insert into message (workspace_id, campaign_recipient_id, to_address, body, state,
         approved_at, queued_at)
       select $1, id, '+447700900123', 'Hi Lena, this isn''t released yet: {{listen_link}}',
         'awaiting_manual', now() - interval '1 day', now() - interval '1 day'
       from place returning (select campaign_id from place)`,
      [workspaceId, trackTitle, lena, suffix],
    );
    campaignId = rows[0]?.campaign_id;
  } finally {
    await pool.end();
  }

  await page.goto(`/campaigns/${campaignId}/review`);
  const row = await openMessage(page, lena);
  await expect(row).toContainText("To change it, press Cancel, then Back to draft.");
  await row.getByRole("link", { name: "Send by hand" }).click();
  const item = page.getByRole("article", { name: lena });
  await expect(item).toContainText("This track is out now.");
  await (await more(item, "Copy only")).click();
  await expect(item).toContainText("The message to send");

  // It was copied, so it may be with Lena already.
  await item.getByRole("button", { name: "Edit" }).click();
  const question = item.getByRole("group", { name: /Did you already send it\?$/ });
  await expect(question.getByRole("button", { name: "Yes, mark as sent" })).toBeFocused();
  await page.screenshot({ path: test.info().outputPath("edit-question.png") });
  await question.getByRole("button", { name: "No, edit it" }).click();

  // Straight to this message, as a draft that needs a new approval.
  await expect(page).toHaveURL(new RegExp(`/campaigns/${campaignId}/review#`));
  await page.getByText("Edit this message").click();
  await expect(page.getByRole("textbox", { name: "Message" })).toContainText("released yet");
  expect(await stateOf(workspaceId, lena, "whatsapp")).toBe("draft");
  await approveAll(page, 1, { byHand: true });
  await page
    .getByRole("link", { name: /Send by hand/ })
    .first()
    .click();

  // Back on the list, ready to copy; the earlier copy does not count as this one.
  await expect(item.getByRole("button", { name: /Copy & open WhatsApp/ })).toBeEnabled();
  await item.getByRole("button", { name: "Mark as sent" }).click();
  await expect(item).toContainText("Copy the message first");
  await (await more(item, "Copy only")).click();
  await expect(item).toContainText("The message to send");
  await item.getByRole("button", { name: "Mark as sent" }).click();
  await expect(page.getByText("All done. Nothing left to send by hand.")).toBeVisible();
  expect(await stateOf(workspaceId, lena, "whatsapp")).toBe("sent");
});

test("the list leaves out who may not be messaged, and asks about a link that was opened", async ({
  page,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const { suffix, trackTitle } = await seed(workspaceId);
  const names = ["Ana", "Ben", "Cleo"].map((name) => `${name} Hand ${suffix}`);
  const [ana = "", ben = "", cleo = ""] = names;
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    await seedWaiting(pool, workspaceId, trackTitle, names);
    await pool.query(
      `update contact set do_not_contact = true where workspace_id = $1 and name = $2`,
      [workspaceId, ben],
    );

    // Two can be sent, on Home, on Sent and on the list.
    for (const path of ["/dashboard", "/sent"]) {
      await page.goto(path);
      // In the page itself: while it loads, its parts also stand hidden outside it.
      await expect(
        page.getByRole("main").getByText("2 WhatsApp messages: you send them yourself."),
      ).toBeVisible();
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/sent/queue");
    await expect(page.getByText("2 messages to send")).toBeVisible();
    await expect(page.getByRole("list", { name: "Messages to send by hand" })).not.toContainText(
      ben,
    );
    const takenOff = page.getByText(
      `1 message was taken off because you marked them do not contact: ${ben}.`,
    );
    await expect(takenOff).toBeVisible();
    await page.screenshot({ path: test.info().outputPath("taken-off.png"), fullPage: true });
    await page.getByRole("button", { name: "Clear" }).click();
    await expect(takenOff).toHaveCount(0);
    expect(await stateOf(workspaceId, ben, "whatsapp")).toBe("cancelled");

    // Ana's was copied, and then her link was opened.
    const item = page.getByRole("article", { name: ana });
    await (await more(item, "Copy only")).click();
    await expect(item).toContainText("The message to send");
    await pool.query(
      `update listen_link set first_viewed_at = now(), last_activity_at = now()
        where workspace_id = $1`,
      [workspaceId],
    );
    await page.reload();
    // Copied before, so the next one can be opened, and it can be copied again.
    await expect(item.getByRole("button", { name: "Sent, open the next one" })).toBeVisible();
    await expect(await more(item, /Copy & open WhatsApp/)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(item.getByRole("group", { name: "More" })).toHaveCount(0);
    await expect(item.getByRole("button", { name: "More" })).toBeFocused();
    await expect(
      item.getByText(`${ana}’s link was opened. Did you send this message?`),
    ).toBeVisible();
    await page.screenshot({ path: test.info().outputPath("opened-question.png") });
    expect(await stateOf(workspaceId, ana, "whatsapp")).toBe("awaiting_manual");

    // Her own page asks the same, and one press answers it.
    const { rows } = await pool.query<{ id: string }>(
      `select id from contact where workspace_id = $1 and name = $2`,
      [workspaceId, ana],
    );
    await page.goto(`/contacts/${rows[0]?.id}`);
    await expect(
      page.getByText(`${ana}’s link was opened. Did you send this message?`),
    ).toBeVisible();
    await page.screenshot({ path: test.info().outputPath("opened-on-contact.png") });
    await page.getByRole("button", { name: "Yes, mark as sent" }).click();
    await expect(page.getByText(/Did you send this message\?/)).toHaveCount(0);
    expect(await stateOf(workspaceId, ana, "whatsapp")).toBe("sent");
    expect(await stateOf(workspaceId, cleo, "whatsapp")).toBe("awaiting_manual");
  } finally {
    await pool.end();
  }
});

test("coming back from a chat on a phone asks once whether it was sent", async ({
  page,
  context,
  browser,
}) => {
  // Two phones in a row take a busy machine close to the usual 30 seconds.
  test.slow();
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const { suffix, trackTitle } = await seed(workspaceId);
  const names = ["Ana", "Ben", "Cleo", "Dora", "Emil", "Finn"].map(
    (name) => `${name} Hand ${suffix}`,
  );
  const [ana = "", ben = "", cleo = "", dora = "", emil = "", finn = ""] = names;
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    await seedWaiting(pool, workspaceId, trackTitle, names);
  } finally {
    await pool.end();
  }
  const origin = new URL(page.url()).origin;
  let hasApp = true;
  let delay = 0;
  const phoneWith = async (device: "iPhone 15" | "Pixel 7") => {
    const phone = await browser.newContext({
      ...devices[device],
      baseURL: origin,
      storageState: await context.storageState(),
    });
    await phone.grantPermissions(["clipboard-read", "clipboard-write"]);
    const asked = await answerChats(
      phone,
      () => hasApp,
      () => delay,
    );
    const phonePage = await phone.newPage();
    await phonePage.addInitScript(() => {
      const realNow = Date.now;
      Date.now = () => Number(window.sessionStorage.getItem("e2e-now") ?? realNow());
    });
    await phonePage.goto("/sent/queue");
    const question = phonePage.getByRole("dialog");
    return {
      phone,
      phonePage,
      asked,
      question,
      yes: question.getByRole("button", { name: "Yes, sent" }),
      notYet: question.getByRole("button", { name: "Not yet" }),
      person: (name: string) => phonePage.getByRole("article", { name }),
      chat: phonePage.getByRole("link", { name: "Open WhatsApp chat", exact: true }),
    };
  };
  const shot = async (phonePage: Page, name: string) => {
    for (const width of [390, 320]) {
      await phonePage.setViewportSize({ width, height: 700 });
      expect(
        await phonePage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
      await phonePage.screenshot({ path: test.info().outputPath(`${name}-${width}.png`) });
    }
  };
  /** What another window does meanwhile: the same list on the artist's computer. */
  const onComputer = async (name: string, button: string) => {
    await page.goto("/sent/queue");
    await page.getByRole("button", { name }).click();
    const item = page.getByRole("article", { name });
    if (button === "Mark as sent") await item.getByRole("button", { name: button }).click();
    else await (await more(item, button)).click();
    await expect(page.getByRole("article", { name })).toHaveCount(0);
  };

  const iphone = await phoneWith("iPhone 15");
  const { phonePage, question, yes, notYet, person, chat } = iphone;
  await expect(phonePage.getByText(/then come back. LinkTrack asks if you sent it/)).toBeVisible();
  await person(ana).getByRole("button", { name: "Copy message" }).tap();
  // Only looking at another app is no reason to ask.
  await backFromApp(phonePage);
  await expect(question).toHaveCount(0);
  await expect(chat).not.toHaveAttribute("target");
  await stopClock(phonePage);
  await chat.tap();
  expect(iphone.phone.pages()).toHaveLength(1);
  // Nothing but the id of the message is kept in the browser.
  expect(
    await phonePage.evaluate(() => window.sessionStorage.getItem("linktrack:chat-opened")),
  ).toMatch(/^[0-9a-f-]{36}$/);

  // Back within a second, as after a double tap: that press answers nothing.
  await backFromApp(phonePage);
  await expect(question).toHaveAccessibleName(`Did you send it to ${ana}?`);
  await expect(yes).toBeFocused();
  await yes.tap();
  await expect(yes).toBeEnabled();
  expect(await stateOf(workspaceId, ana, "whatsapp")).toBe("awaiting_manual");
  // React shows a new part twice in development; the late close event is no answer.
  await question.evaluate((dialog: HTMLDialogElement) => {
    dialog.close();
    dialog.showModal();
  });
  await passPause(phonePage);
  await expect(question).toBeVisible();
  for (const button of [yes, notYet]) {
    expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  }
  await shot(phonePage, "question");

  // Not yet: the same person, with the chat ready, and no second question.
  await notYet.tap();
  await expect(question).toHaveCount(0);
  await expect(person(ana)).toBeVisible();
  await expect(chat).toBeFocused();
  await shot(phonePage, "not-yet");
  await backFromApp(phonePage);
  await expect(question).toHaveCount(0);

  // Closing it is the same answer.
  await chat.tap();
  await backFromApp(phonePage);
  await expect(question).toBeVisible();
  await phonePage.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  await expect(chat).toBeFocused();
  expect(await stateOf(workspaceId, ana, "whatsapp")).toBe("awaiting_manual");

  // Yes marks it as sent and shows the next person.
  await chat.tap();
  await phonePage.waitForTimeout(1100);
  await stopClock(phonePage);
  await backFromApp(phonePage);
  // Not with a tap that was on its way when the question came up.
  await yes.tap();
  await expect(yes).toBeEnabled();
  await passPause(phonePage);
  expect(await stateOf(workspaceId, ana, "whatsapp")).toBe("awaiting_manual");
  await yes.tap();
  await expect(person(ben)).toBeFocused();
  await expect(question).toHaveCount(0);
  await expect(phonePage.getByText("1 sent, 5 to go")).toBeVisible();
  expect(await stateOf(workspaceId, ana, "whatsapp")).toBe("sent");
  await shot(phonePage, "next-person");

  // Without the app the website opens here. Back leads to the same person, not to the first.
  hasApp = false;
  await person(ben).getByRole("button", { name: "Skip" }).tap();
  await person(cleo).getByRole("button", { name: "Copy message" }).tap();
  await expect(chat).toBeFocused();
  await stopClock(phonePage);
  await chat.tap();
  await expect(phonePage).toHaveURL(/^https:\/\/wa\.me\//);
  await phonePage.goBack();
  await expect(question).toHaveAccessibleName(`Did you send it to ${cleo}?`);
  // The same after a load, where the buttons under it did nothing yet.
  await yes.tap();
  await expect(yes).toBeEnabled();
  await passPause(phonePage);
  expect(await stateOf(workspaceId, cleo, "whatsapp")).toBe("awaiting_manual");
  await notYet.tap();
  await expect(person(cleo)).toBeInViewport({ ratio: 0.5 });
  await expect(chat).toBeFocused();
  // Answered once, also after the page is loaded again.
  await phonePage.reload();
  await expect(person(ben)).toBeVisible();
  await expect(question).toHaveCount(0);
  // Copied, so that the server would take a wrong Mark as sent for him below.
  await person(ben).getByRole("button", { name: "Copy message" }).tap();
  await expect(chat).toBeVisible();

  // Marked as sent on the computer meanwhile: the page that waited says so.
  hasApp = true;
  await phonePage.getByRole("button", { name: cleo }).tap();
  await (await more(person(cleo), "Copy message")).tap();
  await chat.tap();
  await onComputer(cleo, "Mark as sent");
  await backFromApp(phonePage);
  await expect(question).toHaveAccessibleName(`Your message to ${cleo}`);
  await expect(question).toContainText("This message is no longer waiting.");
  await expect(yes).toHaveCount(0);
  const ok = question.getByRole("button", { name: "OK" });
  await expect(ok).toBeFocused();
  await shot(phonePage, "changed-elsewhere");
  await ok.tap();
  await expect(question).toHaveCount(0);
  await expect(person(dora)).toBeFocused();

  // And so does a page that is loaded again, where the message is not on the list.
  hasApp = false;
  await person(dora).getByRole("button", { name: "Copy message" }).tap();
  await chat.tap();
  await expect(phonePage).toHaveURL(/^https:\/\/wa\.me\//);
  await onComputer(dora, "Remove from list");
  await phonePage.goBack();
  await expect(question).toHaveAccessibleName(`Your message to ${dora}`);
  await expect(question.getByRole("alert")).toContainText("This message is no longer waiting.");
  // The letters do nothing to the person behind it.
  await phonePage.keyboard.press("s");
  await phonePage.keyboard.press("n");
  await phonePage.keyboard.press("j");
  await phonePage.waitForTimeout(500);
  await expect(question).toHaveAccessibleName(`Your message to ${dora}`);
  expect(await stateOf(workspaceId, ben, "whatsapp")).toBe("awaiting_manual");
  await phonePage.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  await expect(person(ben)).toBeFocused();
  expect(await stateOf(workspaceId, dora, "whatsapp")).toBe("cancelled");
  await iphone.phone.close();

  // Android: one press copies and leaves for the chat, in the same tab.
  hasApp = true;
  const android = await phoneWith("Pixel 7");
  await expect(
    android.phonePage.getByText(/press Copy & open, paste the message there/),
  ).toHaveCount(1);
  await (await more(android.person(ben), "Copy & open WhatsApp")).tap();
  await expect.poll(() => android.asked).toHaveLength(1);
  expect(android.phone.pages()).toHaveLength(1);
  await expect(android.person(ben).getByText(/Your WhatsApp chat with .* is open/)).toBeVisible();
  await android.phonePage.waitForTimeout(1100);
  await backFromApp(android.phonePage);
  await expect(android.question).toHaveAccessibleName(`Did you send it to ${ben}?`);
  await shot(android.phonePage, "android-question");
  await android.phonePage.waitForTimeout(1100);
  await android.yes.tap();
  await expect(android.person(emil)).toBeFocused();
  expect(await stateOf(workspaceId, ben, "whatsapp")).toBe("sent");

  // The website instead of the app, and the answer still counts after the way back.
  hasApp = false;
  delay = 4000;
  // It takes a while to answer, and a second tap or a key marks nobody meanwhile.
  // Pressed from inside the page: Playwright itself waits for the website.
  await android.phonePage.evaluate(() => {
    document.addEventListener(
      "click",
      () =>
        setTimeout(() => {
          const button = document.activeElement as HTMLElement;
          window.sessionStorage.setItem("e2e-pressed", button.textContent);
          button.click();
          for (const key of ["s", "n"]) {
            document.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
          }
        }, 2000),
      { once: true },
    );
  });
  await android.person(emil).getByRole("button", { name: "Copy & open WhatsApp" }).tap();
  await expect(android.phonePage).toHaveURL(/^https:\/\/wa\.me\//);
  await android.phonePage.goBack();
  await expect(android.question).toHaveAccessibleName(`Did you send it to ${emil}?`);
  expect(
    await android.phonePage.evaluate(() => window.sessionStorage.getItem("e2e-pressed")),
  ).toContain("Opening…");
  expect(await stateOf(workspaceId, emil, "whatsapp")).toBe("awaiting_manual");
  await android.phonePage.waitForTimeout(1100);
  await android.yes.tap();
  await expect(android.person(finn)).toBeFocused();
  expect(await stateOf(workspaceId, emil, "whatsapp")).toBe("sent");

  // An answer that came too late after the press: the chat waits for a tap of its own.
  await android.phonePage.evaluate(() => {
    Object.defineProperty(navigator, "userActivation", { value: { isActive: false } });
  });
  await android.person(finn).getByRole("button", { name: "Copy & open WhatsApp" }).tap();
  await expect(android.chat).toBeFocused();
  await expect(android.person(finn).getByText(/Copied. Now press/)).toBeVisible();
  await expect(android.phonePage).toHaveURL(/\/sent\/queue$/);
  await backFromApp(android.phonePage);
  await expect(android.question).toHaveCount(0);
  await android.phone.close();
});
