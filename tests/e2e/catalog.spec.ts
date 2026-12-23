import { expect, test, type Browser, type Page } from "@playwright/test";
import { Pool } from "pg";
import { generateListenToken } from "@/server/crypto/tokens";
import { pulseWav } from "./support/audio";
import { E2E_MAIL_BASE_URL, E2E_MAIL_DATABASE_URL } from "./config";
import { seedListenLinkForTrack } from "./support/listening";
import { signInAsNewMember } from "./support/member";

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
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true, ...second });
  await query(
    `insert into artist_profile (workspace_id, display_name) values ($1, 'Nova Lights')`,
    [workspaceId],
  );
  const nightDrive = await addTrack(workspaceId, "Night Drive");
  const harbourLights = await addTrack(workspaceId, "Harbour Lights");
  return { workspaceId, nightDrive, harbourLights };
}

async function addContact(workspaceId: string): Promise<string> {
  const [row] = await query<{ id: string }>(
    `insert into contact (workspace_id, name, email, email_normalized)
     values ($1, 'Avery Example', 'avery@example.com', 'avery@example.com') returning id`,
    [workspaceId],
  );
  if (!row) throw new Error("could not create the contact");
  return row.id;
}

const givePro = (workspaceId: string) =>
  query(
    `insert into workspace_plan_grant (workspace_id, plan, note) values ($1, 'pro', 'Beta tester')`,
    [workspaceId],
  );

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
  const box = page.getByRole("region", { name: "Catalog" });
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
  await page.goto("/tracks/catalog/results");
  // Each track by itself: one listener and one play.
  await expect(page.getByText(/^1 listener · 1 play · /)).toHaveCount(2);
  await page.goto(`/contacts/${contactId}`);
  await expect(page.getByText("Opened your catalog")).toBeVisible();
  await page
    .getByRole("region", { name: "Catalog" })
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
    page.getByRole("group", { name: "Preview of your catalog page" }).getByText("Harbour Lights"),
  ).toBeVisible();
  await page.getByRole("button", { name: "Save catalog" }).click();
  await expect(page.getByRole("heading", { name: "Available on Pro" })).toBeVisible();
  expect(await query(`select 1 from catalog_track where workspace_id = $1`, [workspaceId])).toEqual(
    [],
  );
});
