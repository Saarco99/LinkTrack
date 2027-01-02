import { expect, test, type Locator, type Page } from "@playwright/test";
import { Pool } from "pg";
import { encrypt } from "@/server/crypto/encryption";
import { createKeyring } from "@/server/crypto/keyring";
import { E2E_DATABASE_URL, E2E_ENCRYPTION_KEY } from "./config";
import { openSettings } from "./support/campaign-settings";
import { seedHeatMap, seedWaveform } from "./support/heat-map";
import { query } from "./support/campaign-message";
import { approveAll, openMessage } from "./support/campaign-review";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { GUIDE_LIMITS, shotOf, type Shot } from "./support/guide-pictures";
import { openDisclosure } from "./support/disclosure";

/*
 * Makes the pictures in the guide (src/components/guide/pictures) from the real
 * screens. Fictional people, example.com addresses and no audio: nothing here
 * may be real (CLAUDE.md §9). Run it after a screen in the guide changes:
 *   CAPTURE_GUIDE_PICTURES=1 pnpm test:e2e guide-pictures
 * The pictures of plans, Connect SoundCloud and creating an account come from
 * the second instance, in guide-pictures-second.spec.ts.
 */

test.skip(
  process.env.CAPTURE_GUIDE_PICTURES !== "1",
  "set CAPTURE_GUIDE_PICTURES=1 to remake the guide's pictures",
);
test.skip(
  !canReachDatabase || !!process.env.E2E_EXTERNAL_BASE_URL,
  "the guide's pictures need the isolated E2E database and app",
);

const ARTIST = "Benno K.";
const DESKTOP = { width: 1120, height: 900 };
// Times in the pictures read the same wherever they are made.
const TIME_ZONE = "Europe/London";
test.use({ timezoneId: TIME_ZONE, ...GUIDE_LIMITS });

/** The page's own title; a preview on the page can have one too. */
function heading(page: Page): Locator {
  return page.getByRole("heading", { level: 1 }).first();
}

/** "All campaigns" or "All EPs and albums" above the title, so no picture cuts it in half. */
function backLink(page: Page): Locator {
  return page.getByRole("link", { name: /All (campaigns|EPs and albums)/ }).first();
}

/** The pictures show the screens, not the notice that the data is made up. */
async function hideSampleNotice(page: Page): Promise<void> {
  await page.addStyleTag({
    content: `[aria-labelledby="sample-data-banner-heading"] { display: none !important; }`,
  });
}

async function visit(page: Page, path: string, sample = false): Promise<void> {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
  if (sample) await hideSampleNotice(page);
}

/** A workspace with the made-up track, people and campaign the app itself offers. */
async function sampleWorkspace(page: Page): Promise<void> {
  await signInAsNewMember(page, { ownWorkspace: true, name: ARTIST });
  await page.getByRole("button", { name: "Show me sample data" }).click();
  await expect(page.getByRole("region", { name: "You’re looking at sample data" })).toBeVisible();
}

/** A workspace of the artist's own: one track, three people and an email account. */
async function seedLibrary(workspaceId: string): Promise<{ trackId: string }> {
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    await pool.query(
      `insert into artist_profile (workspace_id, display_name)
       values ($1, 'Benno K.') on conflict (workspace_id) do update set display_name = excluded.display_name`,
      [workspaceId],
    );
    const track = await pool.query<{ id: string }>(
      `insert into track (workspace_id, title, version, bpm, genre)
       values ($1, 'Two Left Shoes', 'Extended Mix', 124, 'Melodic house') returning id`,
      [workspaceId],
    );
    const trackIds = [track.rows[0]?.id ?? ""];
    for (const title of ["Kiosk", "Sorry Neighbours"]) {
      const other = await pool.query<{ id: string }>(
        `insert into track (workspace_id, title) values ($1, $2) returning id`,
        [workspaceId, title],
      );
      trackIds.push(other.rows[0]?.id ?? "");
    }
    // Something to play, so no screen says the track is missing its audio.
    // A made-up Dropbox link: nothing here ever loads it.
    for (const [index, trackId] of trackIds.entries()) {
      const file = `kiosk-${index + 1}.mp3`;
      await pool.query(
        `insert into track_asset (workspace_id, track_id, kind, purpose, url_encrypted,
           url_display, is_primary)
         values ($1, $2, 'dropbox', 'stream', $3, $4, true)`,
        [
          workspaceId,
          trackId,
          encrypt(
            "asset-url",
            `https://www.dropbox.com/scl/fi/example/${file}?rlkey=example&raw=1`,
            createKeyring(E2E_ENCRYPTION_KEY),
          ),
          `dropbox.com/…/${file}`,
        ],
      );
    }
    await pool.query(
      `insert into channel_account (workspace_id, label, from_name, from_email, smtp_host,
         smtp_port, smtp_security, smtp_username, credentials_encrypted)
       values ($1, 'Benno K.', 'Benno K.', 'benno@example.com', 'smtp.example.com', 587,
         'starttls', 'benno@example.com', 'not-used-by-this-spec')`,
      [workspaceId],
    );
    for (const [name, email, soundcloud] of [
      ["Tom Ashby", "tom.ashby@example.com", "https://soundcloud.com/linktrack-sample-tom"],
      ["Elif Kaya", "elif.kaya@example.com", null],
      ["Marco Riva", "marco.riva@example.com", null],
    ] as const) {
      await pool.query(
        `insert into contact (workspace_id, name, email, email_normalized, soundcloud_url,
           soundcloud_url_normalized)
         values ($1, $2, $3, $3, $4, $4)`,
        [workspaceId, name, email, soundcloud],
      );
    }
    return { trackId: trackIds[0] ?? "" };
  } finally {
    await pool.end();
  }
}

test("capture the guide's pictures from fictional data", async ({ browser, page }) => {
  test.setTimeout(600_000);
  await page.setViewportSize(DESKTOP);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const shot = (name: string, target: Locator, options?: Shot) =>
    shotOf(page, name, target, options);

  // A new account, before and with the sample data.
  await signInAsNewMember(page, { ownWorkspace: true, name: ARTIST });
  await visit(page, "/dashboard");
  await shot("sample-data", page.getByRole("region", { name: "See it with sample data" }));

  await sampleWorkspace(page);
  await visit(page, "/dashboard", true);
  await shot("results", page.getByLabel("Showing"), { height: 560 });
  await visit(page, "/contacts", true);
  await shot("contacts", heading(page), { height: 560 });
  await visit(page, "/leaks", true);
  await shot("leaks", heading(page), { height: 520 });
  await visit(page, "/settings/profile", true);
  await shot("profile", heading(page), { height: 560 });
  await visit(page, "/settings/look", true);
  await shot("look", heading(page), { height: 755 });
  await visit(page, "/settings/email", true);
  await page.getByRole("textbox", { name: "Your name" }).fill("Benno K.");
  await page.getByRole("textbox", { name: "Your email address" }).fill("benno@example.com");
  await page.getByRole("radio", { name: "Gmail" }).check();
  await shot("email", heading(page), { height: 640 });
  await visit(page, "/tracks/new", true);
  await shot("tracks", heading(page), { height: 520 });
  await visit(page, "/contacts", true);
  await page.getByRole("link", { name: "Katrin Vogel" }).first().click();
  await expect(page.getByText("This is a made-up person")).toBeVisible();
  await hideSampleNotice(page);
  await openDisclosure(page, "Activity");
  await shot("replies", page.getByRole("heading", { name: "History" }).first(), {
    height: 460,
  });
  await visit(page, "/campaigns", true);
  await page.getByRole("link", { name: "Wrong Bus, first round" }).first().click();
  await expect(page).toHaveURL(/\/review$/);
  await hideSampleNotice(page);
  await shot("opt-outs", page.getByRole("article", { name: /Wout Claes/ }), { height: 240 });

  // The artist's own track, people and campaign.
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true, name: ARTIST });
  const { trackId } = await seedLibrary(workspaceId);
  await visit(page, "/campaigns/new");
  await page.getByLabel("Campaign name").fill("Two Left Shoes, DJs");
  await page
    .getByLabel("Track", { exact: true })
    .selectOption({ label: "Two Left Shoes (Extended Mix)" });
  await openSettings(page);
  await page.getByLabel("Send from").selectOption({ label: "Benno K. <benno@example.com>" });
  await shot("campaign", heading(page), { from: backLink(page), height: 660 });
  await page.getByRole("button", { name: "Next: pick people" }).click();
  await expect(page).toHaveURL(/\/recipients$/);
  await page.getByLabel("Tom Ashby", { exact: true }).check();
  await page.getByLabel("SoundCloud for Tom Ashby").check();
  await page.getByLabel("Elif Kaya", { exact: true }).check();
  await page.getByRole("button", { name: "Next: write the message" }).click();
  await page.getByRole("textbox", { name: "Subject" }).fill("{{track}} for you, {{first_name}}");
  await page
    .getByRole("textbox", { name: "Message" })
    .fill(
      "Hi {{first_name}},\n\n{{track}} is not out yet, and I think it fits your sets:\n{{listen_link}}\n\nBenno",
    );
  await page.waitForLoadState("networkidle");
  await shot("message", page.getByRole("heading", { name: "Write your message" }), {
    height: 860,
  });
  await page.getByRole("button", { name: "Save as template" }).click();
  const saveDialog = page.getByRole("dialog", { name: "Save as template" });
  await saveDialog.getByRole("textbox", { name: "Template name" }).fill("DJs I know");
  await saveDialog.getByRole("button", { name: "Save template" }).click();
  await expect(saveDialog).toBeHidden();
  await page.getByRole("button", { name: /^Next: review \d messages$/ }).click();
  await expect(page).toHaveURL(/\/review$/);
  const tom = await openMessage(page, "Tom Ashby · Email");
  await tom.getByText("Inbox check:").click();
  await shot("review", tom, { tight: true, height: 700 });
  await page.getByRole("button", { name: "Send later", exact: true }).first().click();
  const later = page.getByRole("dialog", { name: "Send later" });
  await later.getByRole("button", { name: "8 h", exact: true }).click();
  await shot("later", later, { tight: true, height: 620 });
  await later.getByRole("button", { name: "Cancel" }).click();
  await approveAll(page, 3, { byHand: true });
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot("sending", heading(page), { from: backLink(page), height: 560 });
  await visit(page, "/sent/queue");
  await shot("by-hand", heading(page), {
    to: page.getByRole("main").getByRole("article").first(),
  });
  await visit(page, "/campaigns/templates");
  await shot("templates", heading(page), { from: backLink(page), height: 360 });
  await visit(page, "/campaigns");
  await page.getByRole("button", { name: "Use again: “Two Left Shoes, DJs”" }).first().click();
  const copyDialog = page.getByRole("alertdialog");
  await expect(copyDialog.getByRole("heading", { name: "Use this campaign again?" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await shot("copy", copyDialog, { tight: true, pad: 0 });
  await page.keyboard.press("Escape");
  await visit(page, "/settings/email");
  const deliverability = page.getByRole("heading", { name: "Landing in the inbox" });
  await shot("email-settings", deliverability.locator("xpath=ancestor::section[1]"), {
    from: deliverability,
    tight: true,
    height: 480,
  });
  await visit(page, `/tracks/${trackId}/release-day`);
  await shot("release-day", heading(page), {
    from: page
      .getByRole("main")
      .getByRole("link", { name: /Two Left Shoes/ })
      .first(),
    height: 600,
  });
  await visit(page, `/tracks/${trackId}`);
  await openDisclosure(page, "Where it was played");
  await shot("support", page.getByRole("heading", { name: "Where it was played" }), {
    height: 560,
  });
  await visit(page, "/tracks/releases/new");
  await page.getByLabel("EP or album title").fill("Sorry Neighbours EP");
  for (const title of ["Two Left Shoes (Extended Mix)", "Kiosk", "Sorry Neighbours"]) {
    await page.getByLabel("Track to add").selectOption({ label: title });
    await page.getByRole("button", { name: "Add track" }).click();
  }
  await shot("releases", heading(page), { from: backLink(page), height: 620 });

  // A track three people heard.
  const heat = await signInAsNewMember(page, { ownWorkspace: true, name: ARTIST });
  const { trackId: heard } = await seedHeatMap(heat.workspaceId, [
    [
      [0, 60_000, 1],
      [60_000, 75_000, 2],
      [75_000, 120_000, 1],
    ],
    [
      [0, 50_000, 1],
      [60_000, 90_000, 2],
    ],
    [[55_000, 80_000, 1]],
    [[30_000, 120_000, 1]],
  ]);
  await seedWaveform(heat.workspaceId, heard);
  await query("update track set title = 'Nobody Slept' where id = $1", [heard]);
  await visit(page, `/tracks/${heard}`);
  await shot("heat-map", page.getByRole("heading", { name: "Where people listened" }), {
    height: 290,
  });

  // On a phone, Home offers to add LinkTrack to the home screen.
  const phone = await browser.newPage({
    timezoneId: TIME_ZONE,
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    reducedMotion: "reduce",
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1",
  });
  try {
    await signInAsNewMember(phone, { ownWorkspace: true, name: ARTIST });
    await visit(phone, "/dashboard");
    const addToHome = phone.getByRole("button", { name: "Add to Home Screen" });
    await shotOf(phone, "phone", addToHome.locator("xpath=ancestor::section[1]"), {
      phone: true,
    });
  } finally {
    await phone.close();
  }
});
