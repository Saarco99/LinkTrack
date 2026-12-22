import { expect, test, type Locator, type Page } from "@playwright/test";
import { Pool } from "pg";
import { encrypt } from "@/server/crypto/encryption";
import { createKeyring } from "@/server/crypto/keyring";
import { startFakeSoundCloud, type FakeSoundCloud } from "../support/fake-soundcloud";
import { E2E_ENCRYPTION_KEY, E2E_FAKE_SOUNDCLOUD_PORT, E2E_MAIL_DATABASE_URL } from "./config";
import { signInAsNewMember } from "./support/member";

// Runs against the second instance, which has Connect SoundCloud on and sends
// every SoundCloud request to this fake. No test ever reaches SoundCloud, and
// the browser is kept off every other site too. The suite runs no worker: the
// web app starts each check itself, right after the click.
// Fictional people and example.com addresses only (CLAUDE.md §9).

let soundcloud: FakeSoundCloud;

test.beforeAll(async () => {
  soundcloud = await startFakeSoundCloud(E2E_FAKE_SOUNDCLOUD_PORT);
});
test.afterAll(() => soundcloud.close());

function shot(page: Page, name: string) {
  return page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true });
}

/** The box alone, without the phone's fixed bars on top of it. */
function boxShot(box: Locator, name: string) {
  return box.screenshot({
    path: test.info().outputPath(`${name}.png`),
    style: ".fixed, .sticky { visibility: hidden !important; }",
  });
}

async function staysLocal(page: Page) {
  await page.context().route(/^https?:\/\//, (route) => {
    const host = new URL(route.request().url()).hostname;
    return host === "localhost" || host === "127.0.0.1" ? route.continue() : route.abort();
  });
}

async function sql<T extends object = Record<string, unknown>>(
  text: string,
  values: unknown[] = [],
): Promise<T[]> {
  const pool = new Pool({ connectionString: E2E_MAIL_DATABASE_URL, max: 1 });
  try {
    return (await pool.query<T>(text, values)).rows;
  } finally {
    await pool.end();
  }
}

async function seedContact(workspaceId: string, name: string, permalink: string) {
  const url = `https://soundcloud.com/${permalink}`;
  const [row] = await sql<{ id: string }>(
    `insert into contact (workspace_id, name, soundcloud_url, soundcloud_url_normalized)
     values ($1, $2, $3, $3) returning id`,
    [workspaceId, name, url],
  );
  if (!row) throw new Error("insert returned no row");
  return row.id;
}

/** A track with a private SoundCloud link, as the track form saves it. */
async function seedTrack(workspaceId: string, title: string, soundcloudTrackId: string) {
  const [row] = await sql<{ id: string }>(
    "insert into track (workspace_id, title) values ($1, $2) returning id",
    [workspaceId, title],
  );
  if (!row) throw new Error("insert returned no row");
  await sql(
    `insert into track_asset (workspace_id, track_id, kind, purpose, url_encrypted, url_display,
       soundcloud_track_id, is_primary)
     values ($1, $2, 'soundcloud_secret', 'stream', $3, 'soundcloud.com/…', $4, true)`,
    [
      workspaceId,
      row.id,
      encrypt(
        "asset-url",
        "https://soundcloud.com/nova-lights/night-drive/s-E2eSeCrEt",
        createKeyring(E2E_ENCRYPTION_KEY),
      ),
      soundcloudTrackId,
    ],
  );
  return row.id;
}

/** Check now waits 15 minutes between checks; the spec does not. */
async function allowCheckNow(workspaceId: string) {
  await sql(
    `update soundcloud_connection set check_requested_at = now() - interval '1 hour'
     where workspace_id = $1`,
    [workspaceId],
  );
}

async function settled(page: Page) {
  // The check reads one request a second, and the page refreshes itself.
  await expect(page.getByText(/Checking SoundCloud/)).toHaveCount(0, { timeout: 30_000 });
}

test("an artist connects SoundCloud, sees what contacts did there, and disconnects", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await staysLocal(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const { workspaceId } = await signInAsNewMember(page, {
    ownWorkspace: true,
    secondInstance: true,
  });
  const theo = await seedContact(workspaceId, "Theo Example", "dj_theo");
  const ines = await seedContact(workspaceId, "Ines Example", "ines-example");
  const trackId = await seedTrack(workspaceId, "Night Drive", "7001");
  const [mo] = await sql<{ id: string }>(
    "insert into contact (workspace_id, name) values ($1, 'Mo Example') returning id",
    [workspaceId],
  );
  Object.assign(soundcloud.options, {
    followers: ["dj_theo", "a-stranger"],
    tracks: {
      "7001": {
        sharing: "private",
        path: "nova-lights/night-drive",
        secretToken: "s-E2eSeCrEt",
        likes: ["dj_theo", "someone-else"],
        reposts: ["ines-example"],
        comments: [],
      },
    },
  });

  await page.goto("/settings/profile");
  const box = page.getByRole("region", { name: "SoundCloud" });
  await expect(box.getByText(/so you know who's warm/)).toBeVisible();
  await expect(box.getByRole("heading", { name: "What you'll see" })).toBeVisible();
  await expect(box.getByText(/LinkTrack only reads/)).toBeVisible();
  await expect(
    box.getByText("2 of your 3 contacts have a SoundCloud profile saved."),
  ).toBeVisible();
  await expect(box.getByRole("link", { name: "Add profile links in Contacts" })).toHaveAttribute(
    "href",
    "/contacts",
  );
  await expect(box.getByRole("link", { name: "Privacy policy" })).toBeVisible();
  await box.scrollIntoViewIfNeeded();
  await shot(page, "1-connect-phone");
  await boxShot(box, "1-connect-phone-box");

  await box.getByRole("button", { name: "Connect SoundCloud", exact: true }).click();
  await expect(page.getByText("SoundCloud is connected.", { exact: true })).toBeVisible();
  expect(soundcloud.lastAuthorize?.get("code_challenge_method")).toBe("S256");
  expect(soundcloud.lastAuthorize?.has("scope")).toBe(false);
  await settled(page);
  await expect(box.getByText("Connected as Nova Lights")).toBeVisible();
  await expect(box.getByRole("heading", { name: "What you get now" })).toBeVisible();
  await expect(
    box.getByText("1 contact follows you · 2 liked, reposted or commented on your tracks"),
  ).toBeVisible();
  await expect(box.getByRole("link", { name: "Contacts", exact: true })).toHaveAttribute(
    "href",
    "/contacts",
  );
  await expect(box.getByRole("link", { name: "Tracks", exact: true })).toHaveAttribute(
    "href",
    "/tracks",
  );
  // Just checked, so Check now waits.
  await expect(box.getByRole("button", { name: "Check now" })).toBeDisabled();
  await expect(box.getByRole("img", { name: "SoundCloud" })).toBeVisible();
  await shot(page, "2-connected-phone");
  await boxShot(box, "2-connected-phone-box");
  // It only ever read.
  expect(soundcloud.requests.filter((line) => !line.startsWith("GET "))).toEqual([
    "POST /oauth/token",
  ]);

  await page.goto(`/contacts/${theo}`);
  const theoBox = page.getByRole("region", { name: "On SoundCloud" });
  await expect(theoBox.getByText("Follows you")).toBeVisible();
  await expect(theoBox.getByText("Liked Night Drive")).toBeVisible();
  await expect(theoBox.getByText(/Not counted as plays, opens or replies/)).toBeVisible();
  await expect(theoBox.getByRole("link", { name: "SoundCloud" })).toHaveAttribute(
    "href",
    "https://soundcloud.com/dj_theo",
  );
  await theoBox.scrollIntoViewIfNeeded();
  await shot(page, "3-contact-phone");

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/tracks/${trackId}`);
  const trackBox = page.getByRole("region", { name: "On SoundCloud" });
  await expect(trackBox.getByText("5 likes · 1 repost · 0 comments")).toBeVisible();
  await expect(trackBox.getByRole("link", { name: "Theo Example" })).toBeVisible();
  await expect(trackBox.getByRole("link", { name: "Ines Example" })).toBeVisible();
  await expect(trackBox.getByText("and 4 others")).toBeVisible();
  // Strangers are a number, never a name.
  await expect(page.getByText(/someone.else|a-stranger/)).toHaveCount(0);
  // A private track is credited to its uploader's profile, not its secret link.
  await expect(trackBox.getByRole("link", { name: "SoundCloud" })).toHaveAttribute(
    "href",
    "https://soundcloud.com/nova-lights",
  );
  await trackBox.scrollIntoViewIfNeeded();
  await shot(page, "4-track-desktop");

  await page.goto(`/contacts/${ines}`);
  await expect(
    page.getByRole("region", { name: "On SoundCloud" }).getByText("Reposted Night Drive"),
  ).toBeVisible();

  // No profile saved: the box says so and points at the field.
  await page.goto(`/contacts/${mo?.id}`);
  const moBox = page.getByRole("region", { name: "On SoundCloud" });
  await expect(moBox.getByText(/No SoundCloud profile is saved for this contact/)).toBeVisible();
  await moBox.getByRole("link", { name: "Add their SoundCloud profile" }).click();
  await expect(page).toHaveURL(/#soundcloudUrl$/);
  await expect(page.locator("#soundcloudUrl")).toBeInViewport();

  await page.goto("/settings/profile");
  await page.getByRole("button", { name: "Disconnect SoundCloud" }).click();
  await expect(
    page.getByText("SoundCloud is disconnected, and everything LinkTrack read is deleted."),
  ).toBeVisible();
  expect(soundcloud.disconnected).toBeGreaterThan(0);
  await expect(page.getByRole("button", { name: "Connect SoundCloud", exact: true })).toBeVisible();
  await shot(page, "5-disconnected-desktop");
  expect(
    await sql("select 1 from soundcloud_signal where workspace_id = $1", [workspaceId]),
  ).toEqual([]);
  await page.goto(`/contacts/${theo}`);
  await expect(page.getByRole("region", { name: "On SoundCloud" })).toHaveCount(0);
});

test("access withdrawn on SoundCloud is said plainly, and everything read is gone", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await staysLocal(page);
  const { workspaceId } = await signInAsNewMember(page, {
    ownWorkspace: true,
    secondInstance: true,
  });
  const theo = await seedContact(workspaceId, "Theo Example", "dj_theo");
  Object.assign(soundcloud.options, { followers: ["dj_theo"], tracks: {} });
  await page.goto("/settings/profile");
  await page.getByRole("button", { name: "Connect SoundCloud", exact: true }).click();
  await expect(page.getByText("SoundCloud is connected.", { exact: true })).toBeVisible();
  await settled(page);
  await page.goto(`/contacts/${theo}`);
  await expect(page.getByText("Follows you")).toBeVisible();

  soundcloud.revokeAll();
  await allowCheckNow(workspaceId);
  await page.goto("/settings/profile");
  await page.getByRole("button", { name: "Check now" }).click();
  await expect(page.getByText(/SoundCloud no longer lets LinkTrack read your account/)).toBeVisible(
    {
      timeout: 30_000,
    },
  );
  await expect(page.getByRole("button", { name: "Connect SoundCloud", exact: true })).toBeVisible();
  await shot(page, "6-revoked-desktop");
  await page.goto(`/contacts/${theo}`);
  await expect(page.getByText("Follows you")).toHaveCount(0);
});

test("stopping on SoundCloud's page connects nothing and says so", async ({ page }) => {
  await staysLocal(page);
  await signInAsNewMember(page, { ownWorkspace: true, secondInstance: true });
  soundcloud.options.consent = "deny";
  try {
    await page.goto("/settings/profile");
    await page.getByRole("button", { name: "Connect SoundCloud", exact: true }).click();
    await expect(
      page.getByText("You stopped on SoundCloud's page, so nothing was connected."),
    ).toBeVisible();
  } finally {
    soundcloud.options.consent = "allow";
  }
  await expect(page.getByRole("button", { name: "Connect SoundCloud", exact: true })).toBeVisible();
});
