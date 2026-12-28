import { randomUUID } from "node:crypto";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { Pool } from "pg";
import { generateListenToken } from "@/server/crypto/tokens";
import { pulseWav } from "./support/audio";
import { E2E_MAIL_BASE_URL, E2E_MAIL_DATABASE_URL } from "./config";
import { setPlatformAccess } from "./support/admin";
import { seedListenLinkForTrack } from "./support/listening";
import { signInAsNewMember } from "./support/member";
import { openDisclosure } from "./support/disclosure";

// Runs against the second instance, where plans are on. Fictional data only.

const PHONE = { width: 390, height: 844 };
const second = { secondInstance: true } as const;
const SHOTS = process.env.CATALOG_SHOTS;

async function query<Row extends object>(text: string, values: unknown[]): Promise<Row[]> {
  const pool = new Pool({ connectionString: E2E_MAIL_DATABASE_URL, max: 1 });
  try {
    return (await pool.query<Row>(text, values)).rows;
  } finally {
    await pool.end();
  }
}

/** A track with an uploaded file, so it can go in the catalog. */
async function addTrack(workspaceId: string, title: string): Promise<string> {
  const [track] = await query<{ id: string }>(
    `with t as (insert into track (workspace_id, title) values ($1, $2) returning id)
     insert into track_audio
       (workspace_id, track_id, storage_key, original_name, content_type, size_bytes, duration_ms)
     select $1, id, $1 || '/' || gen_random_uuid() || '.mp3', 'a.mp3', 'audio/mpeg', 1000, 300000
     from t returning track_id as id`,
    [workspaceId, title],
  );
  if (!track) throw new Error("could not create the track");
  return track.id;
}

async function newArtist(page: Page) {
  const { workspaceId, userId } = await signInAsNewMember(page, { ownWorkspace: true, ...second });
  await query(
    `insert into artist_profile (workspace_id, display_name) values ($1, 'Nova Lights')`,
    [workspaceId],
  );
  const nightDrive = await addTrack(workspaceId, "Night Drive");
  const harbourLights = await addTrack(workspaceId, "Harbour Lights");
  return { workspaceId, userId, nightDrive, harbourLights };
}

async function addContact(
  workspaceId: string,
  person: { name: string; tags?: string[]; tier?: "A" | "B" | "C" } = { name: "Avery Example" },
): Promise<string> {
  const email = `${person.name.split(" ")[0]?.toLowerCase()}@example.com`;
  const [row] = await query<{ id: string }>(
    `insert into contact (workspace_id, name, email, email_normalized, tags, tier)
     values ($1, $2, $3, $3, $4, $5) returning id`,
    [workspaceId, person.name, email, person.tags ?? [], person.tier ?? null],
  );
  if (!row) throw new Error("could not create the contact");
  return row.id;
}

const givePlan = (workspaceId: string, plan: "pro" | "max") =>
  query(
    `insert into workspace_plan_grant (workspace_id, plan, note) values ($1, $2, 'Beta tester')`,
    [workspaceId, plan],
  );
const givePro = (workspaceId: string) => givePlan(workspaceId, "pro");
const endPlan = (workspaceId: string) =>
  query(
    `update workspace_plan_grant set ends_at = now() - interval '1 minute' where workspace_id = $1`,
    [workspaceId],
  );
const restartPlan = (workspaceId: string) =>
  query(`update workspace_plan_grant set ends_at = null where workspace_id = $1`, [workspaceId]);

/** The person's catalog address, as "Copy link" would make it. */
async function catalogTokenFor(workspaceId: string, contactId: string): Promise<string> {
  const { token, hash } = generateListenToken();
  await query(
    `insert into catalog_link (workspace_id, contact_id, token_hash, token_encrypted)
     values ($1, $2, $3, 'not-read-by-the-page')`,
    [workspaceId, contactId, hash],
  );
  return token;
}

const savedCatalog = async (workspaceId: string) => ({
  settings: await query(
    `select in_emails, audience, audience_lists, audience_tiers::text[] as audience_tiers, words
     from catalog where workspace_id = $1`,
    [workspaceId],
  ),
  tracks: await query(
    `select track_id, download from catalog_track where workspace_id = $1 order by position`,
    [workspaceId],
  ),
});

/** A campaign for these people about one of the artist's tracks, with no message written yet. */
async function seedCampaign(workspaceId: string, trackId: string, contactIds: string[]) {
  const [account] = await query<{ id: string }>(
    `insert into channel_account (workspace_id, label, from_name, from_email, smtp_host, smtp_port,
       smtp_security, smtp_username, credentials_encrypted)
     values ($1, 'Studio', 'Nova Lights', 'nova@example.com', 'smtp.example.com', 587, 'starttls',
       'nova@example.com', 'not-used-by-this-spec') returning id`,
    [workspaceId],
  );
  const [campaign] = await query<{ id: string }>(
    `insert into campaign (workspace_id, name, track_id, channel_account_id, body_template,
       link_expiry_days)
     values ($1, 'Night Drive promo', $2, $3, '', 30) returning id`,
    [workspaceId, trackId, account?.id],
  );
  if (!account || !campaign) throw new Error("could not create the campaign");
  for (const contactId of contactIds) {
    const [recipient] = await query<{ id: string; email: string }>(
      `insert into campaign_recipient (workspace_id, campaign_id, contact_id, channel,
         display_name_snapshot)
       select $1, $2, id, 'email', name from contact where id = $3
       returning id, (select email from contact where id = $3) as email`,
      [workspaceId, campaign.id, contactId],
    );
    await query(
      `insert into message (workspace_id, campaign_recipient_id, channel_account_id, to_address)
       values ($1, $2, $3, $4)`,
      [workspaceId, recipient?.id, account.id, recipient?.email],
    );
  }
  return campaign.id;
}

async function openAsRecipient(browser: Browser) {
  const context = await browser.newContext({ viewport: PHONE, baseURL: E2E_MAIL_BASE_URL });
  const page = await context.newPage();
  const refused: string[] = [];
  page.on("console", (message) => {
    if (/content security policy/i.test(message.text())) refused.push(message.text());
  });
  return { page, refused, close: () => context.close() };
}

const shot = async (page: Page, name: string) => {
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.screenshot({
    path: SHOTS ? `${SHOTS}/${name}.png` : test.info().outputPath(`${name}.png`),
    fullPage: true,
    animations: "disabled",
  });
};

async function buildCatalog(page: Page) {
  await page.goto("/tracks/catalog");
  for (const title of ["Night Drive", "Harbour Lights"]) {
    await page.getByLabel("Add a track").selectOption({ label: title });
    await page.getByRole("button", { name: "Add", exact: true }).click();
  }
  await page.getByLabel("Downloads for Harbour Lights").selectOption("after_answer");
  await page.getByLabel("Add the catalog link to first messages").check();
}

test("an artist on Pro builds a catalog; the person listens, answers to unlock a download, and a play counts once", async ({
  page,
  browser,
}) => {
  // Two tracks played for real, the second for more than the 5 seconds a play needs.
  test.setTimeout(90_000);
  const { workspaceId, nightDrive, harbourLights } = await newArtist(page);
  await givePro(workspaceId);
  const contactId = await addContact(workspaceId);

  await buildCatalog(page);
  const preview = page.getByRole("group", { name: "Preview of your catalog page" });
  await expect(preview.getByRole("heading", { name: "More from Nova Lights" })).toBeVisible();
  await expect(preview.getByText("Answer first to download")).toBeVisible();
  await page.setViewportSize(PHONE);
  await shot(page, "catalog-editor-phone");
  await page.getByRole("button", { name: "Save catalog" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  expect(
    await query<{ track_id: string; download: string }>(
      `select track_id, download from catalog_track where workspace_id = $1 order by position`,
      [workspaceId],
    ),
  ).toEqual([
    { track_id: nightDrive, download: "off" },
    { track_id: harbourLights, download: "after_answer" },
  ]);

  // The artist copies the person's own link from their contact page.
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(`/contacts/${contactId}`);
  const box = await openDisclosure(page, "Catalog");
  await expect(box.getByText("Their catalog page is open.")).toBeVisible();
  await box.getByRole("button", { name: "Copy link" }).click();
  await expect(box.getByText("Link copied.")).toBeVisible();
  const url = await page.evaluate(() => navigator.clipboard.readText());
  expect(url).toMatch(/\/c\/[A-Za-z0-9_-]{22}$/);
  const path = new URL(url).pathname;

  const recipient = await openAsRecipient(browser);
  // The seeded tracks have no stored file, so the audio comes from the test,
  // from the start: the page loads each uploaded track's start as it opens.
  await recipient.page.route(/\/c\/[^/]+\/audio\?/, (route) =>
    route.fulfill({ status: 200, contentType: "audio/wav", body: pulseWav(12) }),
  );
  // What a phone's lock screen would show each time a track starts.
  await recipient.page.addInitScript(() => {
    const titles: string[] = [];
    Object.assign(window, { titlesAtStart: titles });
    document.addEventListener(
      "play",
      () => titles.push(navigator.mediaSession.metadata?.title ?? "none"),
      true,
    );
  });
  await recipient.page.goto(path);
  await expect(
    recipient.page.getByRole("heading", { level: 1, name: "More from Nova Lights" }),
  ).toBeVisible();
  await expect(recipient.page.getByText("Hi Avery, these are for you.")).toBeVisible();
  await expect(recipient.page.getByText("Answer first to download")).toBeVisible();
  await expect(recipient.page.getByRole("link", { name: "Download Harbour Lights" })).toHaveCount(
    0,
  );
  await shot(recipient.page, "catalog-recipient-phone");

  await recipient.page
    .getByRole("group", { name: "Will you play it? Harbour Lights" })
    .getByRole("button", { name: "I'll play it" })
    .click();
  const download = recipient.page.getByRole("link", { name: "Download Harbour Lights" });
  await expect(download).toBeVisible();
  await expect(recipient.page.getByText("Answer first to download")).toHaveCount(0);

  // A play from the page's own beacons, twice in one visit: it counts once.
  const sid = new URL(
    (await download.getAttribute("href")) ?? "",
    E2E_MAIL_BASE_URL,
  ).searchParams.get("s");
  const beacon = (data: Record<string, unknown>) =>
    recipient.page.evaluate(
      async ({ target, body }) => (await fetch(target, { method: "POST", body })).status,
      { target: `${path}/beacon`, body: JSON.stringify({ sid, visible: true, ...data }) },
    );
  expect(await beacon({ events: ["page_view"], listenedMs: 0 })).toBe(204);
  // More than five seconds of real listening, within the time since the page opened.
  await recipient.page.waitForTimeout(6500);
  for (let send = 0; send < 2; send += 1) {
    await beacon({ events: ["play_start"], listenedMs: 6000, track: nightDrive });
  }
  const [counted] = await query<{ plays: number }>(
    `select plays from catalog_link_track where track_id = $1`,
    [nightDrive],
  );
  expect(counted?.plays).toBe(1);

  // Every track has its own player, and one plays at a time.
  const tracks = recipient.page.getByRole("list", { name: "Tracks for you" });
  await tracks.getByRole("button", { name: "Play Night Drive" }).click();
  await expect(tracks.getByRole("button", { name: "Pause Night Drive" })).toBeVisible();
  await tracks.getByRole("button", { name: "Play Harbour Lights" }).click();
  await expect(tracks.getByRole("button", { name: "Pause Harbour Lights" })).toBeVisible();
  await expect(tracks.getByRole("button", { name: "Play Night Drive" })).toBeVisible();
  // Back to a track that played before, and on again.
  await tracks.getByRole("button", { name: "Play Night Drive" }).click();
  await expect(tracks.getByRole("button", { name: "Pause Night Drive" })).toBeVisible();
  await tracks.getByRole("button", { name: "Play Harbour Lights" }).click();
  await expect(tracks.getByRole("button", { name: "Pause Harbour Lights" })).toBeVisible();
  expect(
    await recipient.page.evaluate(
      () => (window as unknown as { titlesAtStart: string[] }).titlesAtStart,
    ),
  ).toEqual(["Night Drive", "Harbour Lights", "Night Drive", "Harbour Lights"]);
  await shot(recipient.page, "catalog-recipient-playing-phone");
  // More than five seconds on the second track count a play for it alone.
  await expect
    .poll(
      async () =>
        Number(
          await tracks
            .getByRole("slider", { name: "Position in Harbour Lights" })
            .getAttribute("aria-valuenow"),
        ),
      { timeout: 15_000 },
    )
    .toBeGreaterThanOrEqual(7);
  await tracks.getByRole("button", { name: "Pause Harbour Lights" }).click();
  await expect
    .poll(
      async () =>
        Object.fromEntries(
          (
            await query<{ track_id: string; plays: number }>(
              `select track_id, plays from catalog_link_track where track_id = any($1)`,
              [[nightDrive, harbourLights]],
            )
          ).map((row) => [row.track_id, row.plays]),
        ),
      { timeout: 15_000 },
    )
    .toEqual({ [nightDrive]: 1, [harbourLights]: 1 });
  expect(recipient.refused).toEqual([]);

  // The artist sees it, and turning the page off closes it like any closed link.
  await page.goto("/tracks/catalog");
  const summary = page.getByRole("region", { name: "Who listened" });
  await expect(summary).toContainText(
    /^Who listened1 person opened it · 1 listened · \d+ download/,
  );
  await expect(summary).toBeInViewport();
  await summary.getByRole("link", { name: "See who listened" }).click();
  await expect(page).toHaveURL(/\/tracks\/catalog\/results$/);
  // Seconds of a track are a share of it, not nothing.
  await expect(page.getByText(/heard [1-9]\d?%|heard to the end/).first()).toBeVisible();
  // Each track by itself: one listener and one play.
  await expect(page.getByText(/^1 listener · 1 play · /)).toHaveCount(2);
  await page.goto(`/contacts/${contactId}`);
  const activity = await openDisclosure(page, "Activity");
  await expect(activity.getByText("Opened your catalog")).toBeVisible();
  await (
    await openDisclosure(page, "Catalog")
  )
    .getByRole("button", { name: "Turn off for this person" })
    .click();
  await expect(page.getByText("Their catalog page is turned off.")).toBeVisible();
  await recipient.page.goto(path);
  await expect(recipient.page.getByText("This link is not available")).toBeVisible();
  await recipient.close();
});

test("a track added since the last visit stays New for the whole visit", async ({
  page,
  browser,
}) => {
  const { workspaceId, nightDrive } = await newArtist(page);
  await givePro(workspaceId);
  const contactId = await addContact(workspaceId);
  await buildCatalog(page);
  await page.getByRole("button", { name: "Save catalog" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  // The person came by two days ago, after Night Drive and before Harbour Lights.
  await query(`update catalog_track set added_at = now() - interval '3 days' where track_id = $1`, [
    nightDrive,
  ]);
  const { token, hash } = generateListenToken();
  await query(
    `insert into catalog_link
       (workspace_id, contact_id, token_hash, token_encrypted, last_visit_at, sessions)
     values ($1, $2, $3, 'not-read-by-the-page', now() - interval '2 days', 1)`,
    [workspaceId, contactId, hash],
  );

  const recipient = await openAsRecipient(browser);
  await recipient.page.route(/\/c\/[^/]+\/audio\?/, (route) =>
    route.fulfill({ status: 200, contentType: "audio/wav", body: pulseWav(12) }),
  );
  await recipient.page.goto(`/c/${token}`);
  const tracks = recipient.page.getByRole("list", { name: "Tracks for you" });
  const harbour = tracks.getByRole("listitem").filter({ hasText: "Harbour Lights" });
  const night = tracks.getByRole("listitem").filter({ hasText: "Night Drive" });
  await expect(harbour.getByText("New", { exact: true })).toBeVisible();
  await expect(night.getByText("New", { exact: true })).toHaveCount(0);
  // The page's own beacon counts this visit, and the visit time moves to now.
  await expect
    .poll(
      async () =>
        (
          await query<{ sessions: number }>(
            `select sessions from catalog_link where contact_id = $1`,
            [contactId],
          )
        )[0]?.sessions,
    )
    .toBe(2);

  // An answer renders the page again, in the same visit.
  await recipient.page
    .getByRole("group", { name: "Will you play it? Harbour Lights" })
    .getByRole("button", { name: "I'll play it" })
    .click();
  await expect(recipient.page.getByRole("link", { name: "Download Harbour Lights" })).toBeVisible();
  await expect(harbour.getByText("New", { exact: true })).toBeVisible();
  await recipient.close();
});

test("a listening page leads to the person's own catalog", async ({ page, browser }) => {
  const { workspaceId, nightDrive } = await newArtist(page);
  await givePro(workspaceId);
  await buildCatalog(page);
  await page.getByRole("button", { name: "Save catalog" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  const { token } = await seedListenLinkForTrack(workspaceId, nightDrive, {}, second);

  const recipient = await openAsRecipient(browser);
  await recipient.page.goto(`/l/${token}`);
  await recipient.page.getByRole("link", { name: "Hear more of my music" }).click();
  await expect(recipient.page).toHaveURL(/\/c\/[A-Za-z0-9_-]{22}$/);
  await expect(
    recipient.page.getByRole("heading", { level: 1, name: "More from Nova Lights" }),
  ).toBeVisible();
  // The catalog's address is never in the listening page itself.
  await recipient.page.goto(`/l/${token}`);
  expect(await recipient.page.content()).not.toMatch(/\/c\/[A-Za-z0-9_-]{22}/);
  await recipient.close();
});

test("an artist on Basic can try the catalog, and saving says it is available on Pro", async ({
  page,
}) => {
  const { workspaceId } = await newArtist(page);
  await buildCatalog(page);
  await expect(
    page
      .getByRole("group", { name: "Preview of your catalog page" })
      .getByRole("list", { name: "Tracks for you" }),
  ).toContainText("Harbour Lights");
  await page.getByRole("button", { name: "Save catalog" }).click();
  await expect(page.getByRole("heading", { name: "Available on Pro" })).toBeVisible();
  expect(await query(`select 1 from catalog_track where workspace_id = $1`, [workspaceId])).toEqual(
    [],
  );
});

const editorPreview = (page: Page) =>
  page.getByRole("group", { name: "Preview of your catalog page" });

/** What the editor shows: each track in order, its download setting, and the words. */
async function expectEditorShows(
  page: Page,
  expected: { tracks: [string, string][]; words: Record<string, string> },
) {
  const rows = page.getByRole("list").filter({ has: page.getByLabel(/^Downloads for /) });
  await expect(rows.getByRole("listitem")).toHaveText(
    expected.tracks.map(([title]) => new RegExp(title)),
  );
  for (const [title, download] of expected.tracks) {
    await expect(page.getByLabel(`Downloads for ${title}`)).toHaveValue(download);
  }
  for (const [label, value] of Object.entries(expected.words)) {
    await expect(page.getByLabel(label, { exact: true })).toHaveValue(value);
  }
}

test("on Pro, the words, the order and each download setting show in the preview, stay after saving, and the person's page shows exactly that", async ({
  page,
  browser,
}) => {
  const { workspaceId, nightDrive, harbourLights } = await newArtist(page);
  await givePro(workspaceId);
  const contactId = await addContact(workspaceId);

  await page.goto("/tracks/catalog");
  // Pressed before the page is ready, the form still posts, never a GET with the catalog in the address.
  await expect(
    page.locator("form").filter({ has: page.locator('input[name="settings"]') }),
  ).toHaveAttribute("method", /^post$/i);
  for (const title of ["Night Drive", "Harbour Lights"]) {
    await page.getByLabel("Add a track").selectOption({ label: title });
    await page.getByRole("button", { name: "Add", exact: true }).click();
  }
  await page.getByRole("button", { name: "Move Harbour Lights up" }).click();
  await page.getByLabel("Downloads for Harbour Lights").selectOption("on");
  await page.getByLabel("Downloads for Night Drive").selectOption("after_answer");
  await page.getByLabel("Page heading").fill("Fresh from the studio");
  await page.getByLabel("Section heading").fill("Promos");
  await page.getByLabel("Line before the link in messages").fill("Also new from me:");

  const preview = editorPreview(page);
  await expect(preview.getByRole("heading", { level: 1 })).toHaveText("Fresh from the studio");
  await expect(preview.getByRole("heading", { level: 2 })).toHaveText("Promos");
  const previewTracks = preview.getByRole("list", { name: "Tracks for you" }).getByRole("listitem");
  await expect(previewTracks).toHaveText([/Harbour Lights/, /Night Drive/]);
  await expect(previewTracks.nth(0).getByText("Download", { exact: true })).toBeVisible();
  await expect(previewTracks.nth(1).getByText("Answer first to download")).toBeVisible();

  await page.getByRole("button", { name: "Save catalog" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  const shown = {
    tracks: [
      ["Harbour Lights", "on"],
      ["Night Drive", "after_answer"],
    ] as [string, string][],
    words: {
      "Page heading": "Fresh from the studio",
      "Section heading": "Promos",
      "Line before the link in messages": "Also new from me:",
    },
  };
  // Saving leaves the editor as it was, and so does opening it again.
  await expectEditorShows(page, shown);
  await page.reload();
  await expectEditorShows(page, shown);
  expect(await savedCatalog(workspaceId)).toEqual({
    settings: [
      {
        in_emails: false,
        audience: "everyone",
        audience_lists: [],
        audience_tiers: [],
        words: {
          heading: "Fresh from the studio",
          section: "Promos",
          emailLine: "Also new from me:",
        },
      },
    ],
    tracks: [
      { track_id: harbourLights, download: "on" },
      { track_id: nightDrive, download: "after_answer" },
    ],
  });

  const recipient = await openAsRecipient(browser);
  await recipient.page.route(/\/c\/[^/]+\/audio\?/, (route) =>
    route.fulfill({ status: 200, contentType: "audio/wav", body: pulseWav(12) }),
  );
  await recipient.page.goto(`/c/${await catalogTokenFor(workspaceId, contactId)}`);
  await expect(recipient.page.getByRole("heading", { level: 1 })).toHaveText(
    "Fresh from the studio",
  );
  await expect(recipient.page.getByRole("heading", { level: 2, name: "Promos" })).toBeVisible();
  const tracks = recipient.page.getByRole("list", { name: "Tracks for you" }).getByRole("listitem");
  await expect(tracks).toHaveText([/Harbour Lights/, /Night Drive/]);
  await expect(tracks.nth(0).getByRole("link", { name: "Download Harbour Lights" })).toBeVisible();
  await expect(tracks.nth(1).getByText("Answer first to download")).toBeVisible();
  await expect(tracks.nth(1).getByRole("link", { name: "Download Night Drive" })).toHaveCount(0);
  expect(recipient.refused).toEqual([]);
  await recipient.close();
});

test("on Max, who gets it is kept, and first messages to those people carry the artist's line", async ({
  page,
}) => {
  const { workspaceId, nightDrive } = await newArtist(page);
  await givePlan(workspaceId, "max");
  const avery = await addContact(workspaceId, { name: "Avery Example", tags: ["Radio"] });
  await addContact(workspaceId, { name: "Blake Example", tags: ["Clubs"], tier: "A" });
  await addContact(workspaceId, { name: "Casey Example", tier: "C" });

  await buildCatalog(page);
  await page.getByLabel("Only some lists or priorities").check();
  await page.getByLabel("Radio").check();
  await page.getByLabel("Priority A").check();
  await page.getByLabel("Line before the link in messages").fill("Also new from me:");
  await page.getByRole("button", { name: "Save catalog" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(page.getByText("2 people get it with the saved settings.")).toBeVisible();

  const expectChoice = async () => {
    await expect(page.getByLabel("Only some lists or priorities")).toBeChecked();
    await expect(page.getByLabel("Radio")).toBeChecked();
    await expect(page.getByLabel("Clubs")).not.toBeChecked();
    await expect(page.getByLabel("Priority A")).toBeChecked();
    await expect(page.getByLabel("Priority C")).not.toBeChecked();
    await expect(page.getByLabel("Add the catalog link to first messages")).toBeChecked();
    await expect(page.getByLabel("Downloads for Harbour Lights")).toHaveValue("after_answer");
  };
  await expectChoice();
  await page.reload();
  await expectChoice();
  expect((await savedCatalog(workspaceId)).settings).toEqual([
    {
      in_emails: true,
      audience: "chosen",
      audience_lists: ["Radio"],
      audience_tiers: ["A"],
      words: { emailLine: "Also new from me:" },
    },
  ]);

  // The composer shows each person's first message as it goes out.
  const campaignId = await seedCampaign(workspaceId, nightDrive, [avery]);
  await page.goto(`/campaigns/${campaignId}/message`);
  const message = page.getByTestId("message-preview");
  await expect(message).toContainText("Also new from me:");
  await expect(message).toContainText("/c/••••••••");
});

test("on Pro, the preview and the person's page are in the artist's look: colours, heading font, background and answer words", async ({
  page,
  browser,
}) => {
  const { workspaceId } = await newArtist(page);
  await givePro(workspaceId);
  const contactId = await addContact(workspaceId);
  // The column is unique, and every run of the suite shares one database.
  const pictureId = randomUUID().replaceAll("-", "").slice(0, 22);
  await query(
    `insert into listening_look (workspace_id, accent, background, heading_font, backdrop,
       backdrop_public_id, backdrop_storage_key, backdrop_content_type, backdrop_size_bytes,
       backdrop_width, backdrop_height)
     values ($1, '#00776b', 'mist', 'serif', 'picture', $2, $3, 'image/webp',
       1000, 1200, 800)`,
    [workspaceId, pictureId, `${workspaceId}/${randomUUID()}.webp`],
  );
  await query(`insert into listening_words (workspace_id, words) values ($1, $2)`, [
    workspaceId,
    JSON.stringify({ yes: "Spinning it" }),
  ]);

  await buildCatalog(page);
  await page.getByRole("button", { name: "Save catalog" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  // Where the look comes from, one step away.
  await expect(page.getByRole("link", { name: "Change the look" })).toHaveAttribute(
    "href",
    "/settings/look",
  );
  await shot(page, "catalog-editor-look");

  const headingFont = (scope: Page | ReturnType<typeof editorPreview>) =>
    scope
      .getByRole("heading", { level: 1 })
      .evaluate((heading) => getComputedStyle(heading).fontFamily);
  const preview = editorPreview(page);
  await expect(preview.getByRole("button", { name: "Spinning it" })).toHaveCount(2);
  await expect(preview.locator(`img[src="/artist-background/${pictureId}"]`)).toHaveCount(1);
  const previewFont = await headingFont(preview);

  const recipient = await openAsRecipient(browser);
  await recipient.page.goto(`/c/${await catalogTokenFor(workspaceId, contactId)}`);
  await expect(recipient.page.getByRole("button", { name: "Spinning it" })).toHaveCount(2);
  await expect(recipient.page.locator(`img[src="/artist-background/${pictureId}"]`)).toHaveCount(1);
  const pageFont = await headingFont(recipient.page);
  expect(pageFont).not.toMatch(/pixel/i);
  expect(previewFont).toBe(pageFont);
  await recipient.close();
});

test("on Basic, every part can be tried and stays on screen, and nothing is saved", async ({
  page,
}) => {
  const { workspaceId } = await newArtist(page);
  await buildCatalog(page);
  await expect(
    page.getByText("Set up your catalog and see the preview here. Saving it needs Pro."),
  ).toBeVisible();
  await page.getByLabel("Page heading").fill("Fresh from the studio");
  await page.getByLabel("Only some lists or priorities").check();
  await page.getByLabel("Priority B").check();
  await expect(editorPreview(page).getByRole("heading", { level: 1 })).toHaveText(
    "Fresh from the studio",
  );
  await page.getByRole("button", { name: "Save catalog" }).click();
  await expect(page.getByRole("heading", { name: "Available on Pro" })).toBeVisible();
  await expectEditorShows(page, {
    tracks: [
      ["Night Drive", "off"],
      ["Harbour Lights", "after_answer"],
    ],
    words: { "Page heading": "Fresh from the studio" },
  });
  await expect(page.getByLabel("Priority B")).toBeChecked();
  expect(await savedCatalog(workspaceId)).toEqual({ settings: [], tracks: [] });
});

test("someone can still opt out on their catalog page after the artist deleted their contact", async ({
  page,
  browser,
}) => {
  const { workspaceId, nightDrive } = await newArtist(page);
  await givePro(workspaceId);
  const contactId = await addContact(workspaceId);
  await buildCatalog(page);
  await page.getByRole("button", { name: "Save catalog" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  // An email reached them.
  await seedCampaign(workspaceId, nightDrive, [contactId]);
  await query(
    `with sent as (update message set state = 'sent', sent_at = now()
       where workspace_id = $1 returning campaign_recipient_id)
     insert into listen_link (workspace_id, campaign_recipient_id, token_issued_at)
     select $1, campaign_recipient_id, now() from sent`,
    [workspaceId],
  );
  const path = `/c/${await catalogTokenFor(workspaceId, contactId)}`;
  const recipient = await openAsRecipient(browser);
  await recipient.page.goto(`${path}/privacy`);
  await expect(recipient.page.getByText("you can still opt out here")).toBeVisible();

  await page.goto(`/contacts/${contactId}`);
  await openDisclosure(page, "Delete contact");
  await page.getByLabel("Yes, permanently delete Avery Example").check();
  await page.getByRole("button", { name: "Delete contact" }).click();
  await expect(page).toHaveURL(/\/contacts\?erased=1$/);

  // Their page, and one that never existed, are the same.
  const main = recipient.page.getByRole("main");
  await recipient.page.goto(`/c/${generateListenToken().token}`);
  await expect(main).toContainText("This link is not available");
  const unknown = await main.innerText();
  await recipient.page.goto(path);
  await expect(main).toContainText("This link is not available");
  expect(await main.innerText()).toBe(unknown);

  await recipient.page.getByRole("link", { name: "Do not contact me again" }).click();
  await expect(recipient.page.getByRole("heading", { level: 1 })).toHaveText(
    "Stop receiving messages from this sender?",
  );
  await recipient.page.getByRole("button", { name: "Stop messages" }).click();
  await expect(
    recipient.page.getByRole("heading", { name: "You will not receive more messages" }),
  ).toBeVisible();
  expect(recipient.refused).toEqual([]);
  await recipient.close();

  // The artist adds them again: they are still opted out.
  await page.goto(`/contacts/${await addContact(workspaceId)}`);
  await expect(
    page.getByText("Their catalog page is closed: they can't be contacted."),
  ).toBeVisible();
});

test("when the plan ends, the person's page closes and the saved catalog is kept until the plan is back", async ({
  page,
  browser,
}) => {
  const { workspaceId } = await newArtist(page);
  await givePro(workspaceId);
  const contactId = await addContact(workspaceId);
  await buildCatalog(page);
  await page.getByLabel("Page heading").fill("Fresh from the studio");
  await page.getByRole("button", { name: "Save catalog" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  const saved = await savedCatalog(workspaceId);
  const path = `/c/${await catalogTokenFor(workspaceId, contactId)}`;
  const recipient = await openAsRecipient(browser);
  await recipient.page.goto(path);
  await expect(recipient.page.getByRole("heading", { level: 1 })).toHaveText(
    "Fresh from the studio",
  );

  await endPlan(workspaceId);
  await recipient.page.goto(path);
  await expect(recipient.page.getByText("This link is not available")).toBeVisible();
  await page.reload();
  await expect(
    page.getByText(
      "Your catalog is kept, but nobody can open it until you have Pro again. Saving changes needs Pro too.",
    ),
  ).toBeVisible();
  await expectEditorShows(page, {
    tracks: [
      ["Night Drive", "off"],
      ["Harbour Lights", "after_answer"],
    ],
    words: { "Page heading": "Fresh from the studio" },
  });
  await page.getByLabel("Page heading").fill("Changed while on Basic");
  await page.getByRole("button", { name: "Save catalog" }).click();
  await expect(page.getByRole("heading", { name: "Available on Pro" })).toBeVisible();
  expect(await savedCatalog(workspaceId)).toEqual(saved);

  await restartPlan(workspaceId);
  await recipient.page.goto(path);
  await expect(recipient.page.getByRole("heading", { level: 1 })).toHaveText(
    "Fresh from the studio",
  );
  await recipient.close();
});

test("a track with no file to download says so, and neither the preview nor the page offers a download", async ({
  page,
  browser,
}) => {
  const { workspaceId } = await newArtist(page);
  await givePro(workspaceId);
  const contactId = await addContact(workspaceId);
  // Heard through a private SoundCloud link only: nothing to download.
  const [lowTide] = await query<{ id: string }>(
    `with t as (insert into track (workspace_id, title) values ($1, 'Low Tide') returning id)
     insert into track_asset (workspace_id, track_id, kind, purpose, url_encrypted, url_display,
       is_primary)
     select $1, id, 'soundcloud_secret', 'stream', 'not-read-by-this-spec',
       'soundcloud.com/example', true from t returning track_id as id`,
    [workspaceId],
  );
  if (!lowTide) throw new Error("could not create the track");

  await page.goto("/tracks/catalog");
  await page.getByLabel("Add a track").selectOption({ label: "Low Tide" });
  await page.getByRole("button", { name: "Add", exact: true }).click();
  const downloads = page.getByLabel("Downloads for Low Tide");
  await expect(page.getByText(/no file to download yet/)).toHaveCount(0);
  await downloads.selectOption("on");
  await expect(downloads).toHaveAccessibleDescription(
    "There's no file to download yet. Upload the audio file or add a download link on the track's page.",
  );
  const preview = editorPreview(page);
  await expect(preview.getByRole("list", { name: "Tracks for you" })).toContainText("Low Tide");
  await expect(preview.getByText("Download", { exact: true })).toHaveCount(0);
  await downloads.selectOption("after_answer");
  await expect(preview.getByText("Answer first to download")).toHaveCount(0);
  await page.getByRole("button", { name: "Save catalog" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();

  const recipient = await openAsRecipient(browser);
  await recipient.page.goto(`/c/${await catalogTokenFor(workspaceId, contactId)}`);
  await expect(recipient.page.getByRole("list", { name: "Tracks for you" })).toContainText(
    "Low Tide",
  );
  await expect(recipient.page.getByRole("link", { name: "Download Low Tide" })).toHaveCount(0);
  await expect(recipient.page.getByText("Answer first to download")).toHaveCount(0);
  await recipient.close();
});

const ARTWORK = "https://artwork.example.com/harbour-lights.png";
// One teal pixel, so the artwork loads without reaching the internet.
const PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgKM8GAAFdAOP+AFCZAAAAAElFTkSuQmCC",
  "base64",
);

test("the preview shows each track as the page does: artwork, details, length, and New for a track added since the last save", async ({
  page,
}) => {
  const { workspaceId, harbourLights } = await newArtist(page);
  await givePro(workspaceId);
  await query(
    `update track set artwork_url = $2, bpm = 124, musical_key = '8A', genre = 'House'
     where id = $1`,
    [harbourLights, ARTWORK],
  );
  await page.route(ARTWORK, (route) =>
    route.fulfill({ contentType: "image/png", body: PIXEL_PNG }),
  );
  await page.goto("/tracks/catalog");
  await page.getByLabel("Add a track").selectOption({ label: "Night Drive" });
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("button", { name: "Save catalog" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();

  // Anyone who came by before sees a track added now as New.
  await page.reload();
  await page.getByLabel("Add a track").selectOption({ label: "Harbour Lights" });
  await page.getByRole("button", { name: "Add", exact: true }).click();
  const rows = editorPreview(page)
    .getByRole("list", { name: "Tracks for you" })
    .getByRole("listitem");
  const harbour = rows.filter({ hasText: "Harbour Lights" });
  await expect(harbour.locator(`img[src="${ARTWORK}"]`)).toBeVisible();
  await expect(harbour.getByText("New", { exact: true })).toBeVisible();
  await expect(harbour.getByText("Unreleased · 124 BPM · 8A · House")).toBeVisible();
  await expect(harbour.getByText("5:00", { exact: true })).toBeVisible();
  const night = rows.filter({ hasText: "Night Drive" });
  await expect(night.getByText("Unreleased", { exact: true })).toBeVisible();
  await expect(night.getByText("New", { exact: true })).toHaveCount(0);
  await harbour.scrollIntoViewIfNeeded();
  await shot(page, "catalog-preview-rows");
});

test("a site admin's own catalog follows their plan like anyone's", async ({ page }) => {
  const { workspaceId, userId } = await newArtist(page);
  await setPlatformAccess(userId, { admin: true, twoFactor: true, ...second });
  await buildCatalog(page);
  await expect(
    page.getByText("Set up your catalog and see the preview here. Saving it needs Pro."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Save catalog" }).click();
  await expect(page.getByRole("heading", { name: "Available on Pro" })).toBeVisible();
  expect((await savedCatalog(workspaceId)).tracks).toEqual([]);

  // A plan given to their own account, as from Admin, Users.
  await givePlan(workspaceId, "max");
  await buildCatalog(page);
  await expect(page.getByRole("region", { name: "A catalog needs Pro" })).toHaveCount(0);
  await page.getByRole("button", { name: "Save catalog" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  expect((await savedCatalog(workspaceId)).tracks).toHaveLength(2);
});

test("a catalog without a track that plays leads to adding one, and says first what it needs", async ({
  page,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true, ...second });
  await page.goto("/tracks/catalog");
  await expect(
    page
      .getByRole("region", { name: "A catalog needs Pro" })
      .getByRole("link", { name: "See the plans" }),
  ).toHaveAttribute("href", "/settings/plan");
  await expect(page.getByText("You have no track with audio yet.")).toBeVisible();
  await expect(page.getByText("All your tracks are in the catalog.")).toHaveCount(0);
  await expect(page.getByRole("main").getByRole("link", { name: "Add a track" })).toHaveAttribute(
    "href",
    "/tracks/new",
  );

  await query(`insert into track (workspace_id, title) values ($1, 'Silent Tide')`, [workspaceId]);
  await page.reload();
  await expect(page.getByRole("link", { name: "Add audio to a track" })).toHaveAttribute(
    "href",
    "/tracks",
  );
});
