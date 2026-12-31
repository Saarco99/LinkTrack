import { mkdirSync } from "node:fs";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { setPlatformAccess } from "./support/admin";
import { pulseWav } from "./support/audio";
import { openDisclosure } from "./support/disclosure";
import { becomeListener } from "./support/listener";
import { queryMail } from "./support/mail-database";
import { signInAsNewMember } from "./support/member";
import { storeStreamCopy } from "./support/stream-copy";

// Runs against the second instance (playwright.config.ts), where the pool is
// open. One story, in order (ADR-0007). Fictional people only.
test.describe.configure({ mode: "serial" });

const PHONE = { width: 390, height: 844 };
/** Set to a folder to keep pictures of the screens. */
const SHOTS = process.env.POOL_SCREENSHOTS;

/** An admin of the second instance, on the page with the reports. */
async function openAdmin(browser: Browser): Promise<Page> {
  const admin = await browser.newPage();
  const account = await signInAsNewMember(admin, { ownWorkspace: true, secondInstance: true });
  await setPlatformAccess(account.userId, { admin: true, twoFactor: true, secondInstance: true });
  await admin.goto("/admin/pool");
  return admin;
}

let artist: Page;
let listener: Page;
let workspaceId: string;
let trackId: string;

test.beforeAll(async ({ browser }) => {
  [artist, listener] = await Promise.all([browser.newPage(), browser.newPage()]);
  ({ workspaceId } = await signInAsNewMember(artist, { ownWorkspace: true, secondInstance: true }));
  await queryMail(
    `update "user" set email_verified = true
     where id = (select user_id from workspace_member where workspace_id = $1)`,
    [workspaceId],
  );
  await queryMail("insert into artist_profile (workspace_id, display_name) values ($1, $2)", [
    workspaceId,
    "Nova Lights",
  ]);
  await becomeListener(listener, "Mara Voss");
});
test.afterAll(() => Promise.all([artist.close(), listener.close()]));

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

/** Nothing sideways on a small phone, in both reading directions. */
async function fitsPhone(page: Page) {
  await page.setViewportSize({ width: 320, height: 700 });
  for (const dir of ["ltr", "rtl"]) {
    await page.evaluate((value) => (document.documentElement.dir = value), dir);
    const wider = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(wider, dir).toBeLessThanOrEqual(0);
  }
  await page.evaluate(() => (document.documentElement.dir = "ltr"));
}

test("an empty pool says so, and a track without a file cannot go in", async () => {
  await listener.goto("/pool");
  await expect(listener.getByText("There are no tracks yet.")).toBeVisible();

  await artist.goto("/tracks/new");
  await artist.getByLabel("Title", { exact: true }).fill("Night Drive");
  await artist.getByLabel("Genre").fill("Melodic House & Techno");
  await artist.getByRole("button", { name: "Create track" }).click();
  await expect(artist).toHaveURL(/\/tracks\/[0-9a-f-]{36}$/);
  trackId = artist.url().split("/").at(-1) ?? "";
  const row = await openDisclosure(artist, "Track pool");
  await expect(row.getByText("Upload the audio file above first.")).toBeVisible();
  await expect(row.getByRole("button", { name: "Put in the pool" })).toHaveCount(0);
});

test("the artist puts a track in, after confirming the rights", async () => {
  await artist.setViewportSize(PHONE);
  await artist.locator('input[type="file"]').setInputFiles({
    name: "night-drive.wav",
    mimeType: "audio/wav",
    buffer: pulseWav(),
  });
  await expect(artist.getByRole("slider", { name: "Position in Night Drive" })).toBeVisible();
  // The suite runs no worker. A browser plays a WAV under any name.
  await storeStreamCopy(workspaceId, trackId, pulseWav(), queryMail);
  await artist.reload();

  const row = await openDisclosure(artist, "Track pool");
  await expect(row.getByLabel("Main genre")).toHaveValue("melodic_techno");
  await row.getByLabel("Second genre (optional)").selectOption({ label: "Techno" });
  await row.getByRole("radio", { name: "7 days" }).check();
  await fitsPhone(artist);
  await artist.setViewportSize(PHONE);
  await shot(artist, "artist-form");
  await row.getByRole("button", { name: "Put in the pool" }).click();

  // Error state: the rights are missing, and what was chosen stays.
  const rights = row.getByRole("checkbox", { name: /I own the rights/ });
  await expect(rights).toBeFocused();
  await expect(row.getByText("This field is required.")).toBeVisible();
  await expect(row.getByLabel("Second genre (optional)")).toHaveValue("techno");
  await expect(row.getByRole("radio", { name: "7 days" })).toBeChecked();
  await rights.check();
  await row.getByRole("button", { name: "Put in the pool" }).click();
  await expect(row.getByText(/Everybody in the pool can hear this track until/)).toBeVisible();
  await expect(row.getByText("Melodic techno · Techno")).toBeVisible();
  await shot(artist, "artist-in");
});

test("a listener finds it by genre and hears it", async () => {
  await listener.setViewportSize(PHONE);
  await listener.goto("/pool");
  const card = listener.getByRole("listitem").filter({ hasText: "Night Drive" });
  await expect(card.getByText("Nova Lights")).toBeVisible();
  await expect(card.getByText("Unreleased")).toBeVisible();
  await expect(card.getByText("6 days left")).toBeVisible();

  const genres = listener.getByRole("navigation", { name: "Genre" });
  await genres.getByRole("link", { name: /^Techno/ }).click();
  await expect(listener).toHaveURL(/genre=techno/);
  await expect(genres.getByRole("link", { name: /^Techno/ })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(card).toBeVisible();

  const asked = listener.waitForResponse((response) => response.url().endsWith("/audio"));
  await card.getByRole("button", { name: "Play Night Drive" }).first().click();
  const answer = await asked;
  expect(answer.ok()).toBe(true);
  expect(new URL(answer.url()).pathname).toMatch(/^\/pool\/tracks\/[0-9a-f-]{36}\/audio$/);
  await expect
    .poll(() => card.locator("audio").evaluate((audio: HTMLAudioElement) => audio.currentTime))
    .toBeGreaterThan(0.3);
  // Another page of the pool: the sound stops with the page, and does not start by itself.
  const sound = await card.locator("audio").elementHandle();
  await listener.getByRole("link", { name: "Settings" }).click();
  await expect(listener.getByRole("heading", { name: "Listener settings" })).toBeVisible();
  expect(await sound!.evaluate((audio: HTMLAudioElement) => audio.paused)).toBe(true);
  await listener.goBack();
  await expect(card).toBeVisible();
  await shot(listener, "pool-phone");
  await fitsPhone(listener);
  await listener.setViewportSize({ width: 1280, height: 900 });
  await shot(listener, "pool-desktop");
  // Nothing on the page leads to the file, the artist's account or the track itself.
  const html = await listener.content();
  expect(html).not.toContain(workspaceId);
  expect(html).not.toContain(trackId);
  expect(html).not.toContain(".mp3");
});

test("a listener likes it, and the artist gets numbers without a name", async () => {
  await listener.setViewportSize(PHONE);
  await listener.goto("/pool");
  const card = listener.getByRole("listitem").filter({ hasText: "Night Drive" });
  const like = card.getByRole("button", { name: "Like", exact: true });
  const wouldPlay = card.getByRole("button", { name: "I'd play it" });
  await expect(like).toHaveAttribute("aria-pressed", "false");
  await like.click();
  await expect(like).toHaveAttribute("aria-pressed", "true");
  await wouldPlay.click();
  await expect(wouldPlay).toHaveAttribute("aria-pressed", "true");
  await like.click();
  await expect(like).toHaveAttribute("aria-pressed", "false");
  // Another view and back: the browser shows the older page, with the newest presses.
  await listener.getByRole("link", { name: "Ending soon" }).click();
  await expect(listener).toHaveURL(/order=ending/);
  await wouldPlay.click();
  await expect(wouldPlay).toHaveAttribute("aria-pressed", "false");
  await listener.goBack();
  await expect(listener).not.toHaveURL(/order=ending/);
  await expect(wouldPlay).toHaveAttribute("aria-pressed", "false");
  await wouldPlay.click();
  await expect(wouldPlay).toHaveAttribute("aria-pressed", "true");
  await listener.reload();
  await expect(wouldPlay).toHaveAttribute("aria-pressed", "true");
  await expect(like).toHaveAttribute("aria-pressed", "false");
  await fitsPhone(listener);
  await listener.setViewportSize(PHONE);
  await shot(listener, "reactions");

  // The whole track, which is a play and three quarters of it.
  await card.getByRole("button", { name: "Play Night Drive" }).first().click();
  await expect
    .poll(() => card.locator("audio").evaluate((audio: HTMLAudioElement) => audio.ended), {
      timeout: 20_000,
    })
    .toBe(true);
  await listener.getByRole("link", { name: "Settings" }).click();
  await expect(listener.getByRole("heading", { name: "Listener settings" })).toBeVisible();

  const row = artist.locator("section", {
    has: artist.getByRole("heading", { name: "Track pool" }),
  });
  const number = (name: string) => row.locator("dl > div").filter({ hasText: name }).locator("dd");
  await expect
    .poll(async () => {
      await artist.reload();
      return number("Heard three quarters or more").textContent();
    })
    .toBe("1");
  await expect(number("People who played it")).toHaveText("1");
  await expect(number("Plays")).toHaveText("1");
  await expect(number("Likes")).toHaveText("0");
  await expect(number("I'd play it")).toHaveText("1");
  expect(await artist.content()).not.toContain("Mara Voss");
  await fitsPhone(artist);
  await artist.setViewportSize(PHONE);
  await shot(artist, "artist-numbers");
});

test("a listener writes to the artist, who can answer or report it", async ({ browser }) => {
  await listener.setViewportSize(PHONE);
  await listener.goto("/pool");
  const card = listener.getByRole("listitem").filter({ hasText: "Night Drive" });
  await card.getByRole("button", { name: "Write to the artist of Night Drive" }).click();
  const comment = card.getByLabel("Your comment");
  await expect(comment).toBeFocused();
  await comment.fill("The break at two minutes is great.");
  await card.getByRole("button", { name: "Save comment" }).click();
  await expect(card.getByText("Saved. The artist can read it now.")).toBeFocused();
  await expect(comment).toHaveValue("The break at two minutes is great.");
  await fitsPhone(listener);
  await listener.setViewportSize(PHONE);

  // The name comes with the comment, the address only with the button.
  const row = artist.locator("section", {
    has: artist.getByRole("heading", { name: "Track pool" }),
  });
  await artist.reload();
  await expect(row.getByText("The break at two minutes is great.")).toBeVisible();
  await expect(row.getByText("Mara Voss")).toBeVisible();
  await expect(row.getByRole("link", { name: /@/ })).toHaveCount(0);
  const contact = card.getByRole("button", { name: "Let this artist contact me" });
  await contact.click();
  await expect(contact).toHaveAttribute("aria-pressed", "true");
  await expect(contact).toBeFocused();
  await shot(listener, "write");
  await artist.reload();
  await expect(row.getByRole("link", { name: /@/ })).toHaveAttribute("href", /^mailto:/);
  await fitsPhone(artist);
  await artist.setViewportSize(PHONE);
  await shot(artist, "artist-notes");
  // Taken back in the settings, where it also works when the track is gone.
  await listener.getByRole("link", { name: "Settings" }).click();
  const shown = listener.getByRole("region", { name: "What artists got from you" });
  await expect(shown.getByText("The break at two minutes is great.")).toBeVisible();
  await fitsPhone(listener);
  await listener.setViewportSize(PHONE);
  await shot(listener, "shown");
  await shown.getByRole("button", { name: /^Stop showing my address/ }).click();
  await expect(shown.getByText("You let this artist see your name")).toHaveCount(0);
  // The pool page knows it, whichever way they go back to it.
  const contactIs = (pressed: boolean) =>
    card.getByRole("button", {
      name: "Let this artist contact me",
      pressed,
      includeHidden: true,
    });
  for (const back of ["the browser", "the logo"]) {
    if (back === "the browser") await listener.goBack();
    else await listener.getByRole("banner").getByRole("link").first().click();
    await expect(card, back).toBeVisible();
    await expect(contactIs(false), back).toHaveCount(1);
    await expect(contactIs(true), back).toHaveCount(0);
    await expect(card.getByText("The artist can contact you."), back).toHaveCount(0);
    await listener.getByRole("link", { name: "Settings" }).click();
    await expect(shown).toBeVisible();
  }
  await listener.goto("/pool");

  // Closed after a reload, and the comment is still there.
  await listener.reload();
  await expect(card.getByText("You wrote to the artist.")).toBeVisible();

  await artist.reload();
  await expect(row.getByRole("link", { name: /@/ })).toHaveCount(0);
  await row.getByRole("button", { name: "Report the comment by Mara Voss" }).click();
  await row.getByLabel("What is wrong?").selectOption({ label: "It is misleading or spam" });
  await row.getByRole("button", { name: "Send report" }).click();
  await expect(row.getByText("Thank you, your report arrived.")).toBeVisible();

  const admin = await openAdmin(browser);
  const reported = admin.getByRole("article").filter({ hasText: "Comment on Night Drive" });
  await expect(reported.getByText("The break at two minutes is great.")).toBeVisible();
  await fitsPhone(admin);
  await admin.setViewportSize({ width: 1280, height: 900 });
  await shot(admin, "admin-comment");
  await reported.getByRole("button", { name: "Delete the comment" }).click();
  await reported.getByLabel("Reason for whoever wrote it").fill("It is an advert.");
  await reported.getByRole("button", { name: "Delete the comment" }).click();
  await expect(admin.getByText("No report is waiting.")).toBeVisible();
  await admin.close();

  await artist.reload();
  await expect(row.getByText("The break at two minutes is great.")).toHaveCount(0);
  await listener.reload();
  await card.getByRole("button", { name: "Write to the artist of Night Drive" }).click();
  await expect(card.getByText(/LinkTrack deleted your comment on this track/)).toBeVisible();
  await expect(card.getByLabel("Your comment")).toHaveCount(0);
});

test("the Top 10 shows places, and says how they are worked out", async () => {
  await listener.setViewportSize(PHONE);
  await listener.goto("/pool");
  const order = listener.getByRole("navigation", { name: "Order" });
  await order.getByRole("link", { name: "Top 10" }).click();
  await expect(listener).toHaveURL(/order=top/);
  await expect(listener.getByText("No Top 10 here yet.")).toBeVisible();
  await listener.getByText("How the Top 10 works").click();
  await expect(listener.getByText("Nobody can pay for a place.")).toBeVisible();

  // The suite runs no worker, which works the points out every hour.
  await queryMail(
    `insert into pool_chart (entry_id, workspace_id, points, worked_out_at)
     select id, workspace_id, 12, now() from pool_entry where workspace_id = $1`,
    [workspaceId],
  );
  await listener.reload();
  const card = listener.getByRole("listitem").filter({ hasText: "Night Drive" });
  await expect(card.getByText("Place 1", { exact: true })).toBeVisible();
  await expect(listener.getByText(/^Worked out every hour, the last time/)).toBeVisible();
  await fitsPhone(listener);
  await listener.setViewportSize(PHONE);
  await shot(listener, "top");
  const genres = listener.getByRole("navigation", { name: "Genre" });
  await genres.getByRole("link", { name: /^Techno/ }).click();
  await expect(listener).toHaveURL(/genre=techno/);
  await expect(card.getByText("Place 1", { exact: true })).toBeVisible();

  await artist.reload();
  await expect(artist.getByText("Place 1 in the Top 10", { exact: true })).toBeVisible();
  await expect(artist.getByText("Place 1 in the Top 10 of Melodic techno")).toBeVisible();
  await fitsPhone(artist);
  await artist.setViewportSize(PHONE);
  await shot(artist, "artist-places");
});

test("a listener finds their tracks again, and clears the history", async () => {
  await listener.setViewportSize(PHONE);
  await listener.goto("/pool");
  await listener.getByRole("link", { name: "My tracks" }).click();
  const liked = listener.getByRole("region", { name: "Liked" });
  const played = listener.getByRole("region", { name: "Played" });
  await expect(liked.getByText("I'd play it")).toBeVisible();
  await expect(played.getByText(/heard to the end$/)).toBeVisible();
  await fitsPhone(listener);
  await listener.setViewportSize(PHONE);
  await shot(listener, "mine");

  await played.getByRole("link", { name: "Night Drive" }).click();
  await expect(listener).toHaveURL(/\/pool\?track=/);
  await expect(listener.getByRole("button", { name: "Play Night Drive" }).first()).toBeVisible();
  await expect(listener.getByRole("navigation", { name: "Genre" })).toHaveCount(0);
  await listener.getByRole("link", { name: "All tracks" }).click();
  await expect(listener.getByRole("navigation", { name: "Genre" })).toBeVisible();

  // A track that is gone, or never was: the same words.
  await listener.goto("/pool?track=7f1d1c4e-2f43-4a59-9d0a-0f4b8a2d6c11");
  await expect(listener.getByText("This track has left the pool.")).toBeVisible();
  await listener.getByRole("link", { name: "All tracks" }).click();
  await expect(listener.getByRole("navigation", { name: "Genre" })).toBeVisible();

  await listener.getByRole("link", { name: "My tracks" }).click();
  const clear = played.getByRole("button", { name: "Clear my history" });
  await clear.click();
  await expect(played.getByRole("status").getByText("Hold the button")).toBeVisible();
  await clear.click({ delay: 1200 });
  await expect(played.getByText("Nothing yet.")).toBeVisible();
  await expect(played.getByRole("status").getByText("Your history is deleted.")).toBeVisible();
  // The button went with the list, so the keyboard goes on from the heading.
  await expect(played.getByRole("heading", { name: "Played" })).toBeFocused();
  await liked.getByRole("button", { name: "Take back what you pressed on Night Drive" }).click();
  await expect(liked.getByText("Nothing yet.")).toBeVisible();
  await expect(liked.getByRole("status").getByText("Taken back: Night Drive")).toBeVisible();
  await expect(liked.getByRole("heading", { name: "Liked" })).toBeFocused();
  // Back shows the pool as it is now, not as Next.js kept it.
  await listener.goBack();
  const wouldPlay = listener.getByRole("button", { name: /I'd play it/ }).first();
  await expect(wouldPlay).toHaveAttribute("aria-pressed", "false");
  // The artist's page keeps the plays, and the like that was taken back is gone.
  await artist.reload();
  const number = (name: string) =>
    artist.locator("dl > div").filter({ hasText: name }).locator("dd");
  await expect(number("People who played it")).toHaveText("1");
  await expect(number("I'd play it")).toHaveText("0");
});

test("only a listener gets the sound", async ({ browser }) => {
  const [entry] = await queryMail<{ id: string }>(
    "select id from pool_entry where workspace_id = $1",
    [workspaceId],
  );
  const audio = `/pool/tracks/${entry!.id}/audio`;
  expect((await listener.request.get(audio)).status()).toBe(200);
  // The artist has not said who they are as a listener yet.
  expect((await artist.request.get(audio)).status()).toBe(404);
  const stranger = await browser.newPage();
  expect((await stranger.request.get(audio)).status()).toBe(404);
  await stranger.close();
});

test("a listener reports it, an admin takes it out and puts it back", async ({ browser }) => {
  await listener.setViewportSize(PHONE);
  await listener.goto("/pool");
  const card = listener.getByRole("listitem").filter({ hasText: "Night Drive" });
  await card.getByRole("button", { name: "Report Night Drive" }).click();
  await expect(card.getByLabel("What is wrong?")).toBeFocused();
  await card.getByLabel("What is wrong?").selectOption({ label: "Something else" });
  await card.getByRole("button", { name: "Send report" }).click();
  // Error state: "Something else" needs words, and the choice stays.
  await expect(card.getByLabel("Tell us more")).toBeFocused();
  await expect(card.getByLabel("What is wrong?")).toHaveValue("other");
  await fitsPhone(listener);
  await listener.setViewportSize(PHONE);
  await shot(listener, "report-form");
  await card.getByLabel("Tell us more").fill("This is by Lena Hart.");
  await card.getByRole("button", { name: "Send report" }).click();
  const answer = card.getByText("Thank you, your report arrived.");
  await expect(answer).toBeVisible();
  await expect(answer).toBeFocused();
  await listener.reload();
  await expect(card.getByText("You reported this already.")).toBeVisible();

  const admin = await openAdmin(browser);
  const reported = admin.getByRole("article").filter({ hasText: "Night Drive" });
  await expect(reported.getByText("This is by Lena Hart.")).toBeVisible();
  await expect(reported.getByText("In the pool now")).toBeVisible();
  await fitsPhone(admin);
  await admin.setViewportSize({ width: 1280, height: 900 });
  await shot(admin, "admin-pool");
  await reported.getByRole("button", { name: "Take out of the pool" }).click();
  await expect(reported.getByLabel("Reason for the artist")).toBeFocused();
  await reported.getByLabel("Reason for the artist").fill("Lena Hart made this track.");
  await reported.getByRole("button", { name: "Take out of the pool" }).click();
  await expect(admin.getByText("No report is waiting.")).toBeVisible();

  await listener.reload();
  await expect(listener.getByText("There are no tracks yet.")).toBeVisible();
  await artist.reload();
  const row = await openDisclosure(artist, "Track pool");
  await expect(row.getByText("Why: Lena Hart made this track.")).toBeVisible();
  await expect(row.getByRole("button", { name: "Keep it out" })).toBeVisible();
  await fitsPhone(artist);
  await artist.setViewportSize(PHONE);
  await shot(artist, "artist-removed");
  await expect(row.getByText("This is by Lena Hart.")).toHaveCount(0);

  await admin.getByRole("link", { name: "Decided" }).click();
  await reported.getByRole("button", { name: "Put back" }).click();
  await expect(reported.getByText("In the pool now")).toBeVisible();
  await listener.reload();
  await expect(card).toBeVisible();

  // The whole account, from its page in the admin area.
  await reported.getByRole("link", { name: /^Account:/ }).click();
  await admin.getByLabel("Reason for this person").fill("Other people's music, twice.");
  await admin.getByRole("button", { name: "Block from the pool" }).click();
  await expect(admin.getByText(/^Blocked from the track pool since/)).toBeVisible();
  await listener.reload();
  await expect(card).toHaveCount(0);
  await artist.goto("/pool");
  await expect(artist.getByText("Your account cannot use the pool.")).toBeVisible();
  await expect(artist.getByText("Why: Other people's music, twice.")).toBeVisible();
  await admin.getByRole("button", { name: "Lift the block" }).click();
  await expect(admin.getByRole("button", { name: "Block from the pool" })).toBeVisible();
  await artist.goto(`/tracks/${trackId}`);
  await admin.close();
});

test("the player goes when the time ends, and after Take it out now", async () => {
  await queryMail(
    "update pool_entry set ends_at = now() + interval '4 seconds' where workspace_id = $1",
    [workspaceId],
  );
  await listener.goto("/pool");
  const card = listener.getByRole("listitem").filter({ hasText: "Night Drive" });
  await expect(card.getByText("Less than an hour left")).toBeVisible();
  await expect(card.getByText("This track has left the pool.")).toBeVisible();
  await expect(card.locator("audio")).toHaveCount(0);
  await listener.reload();
  await expect(listener.getByText("There are no tracks yet.")).toBeVisible();

  await queryMail(
    "update pool_entry set ends_at = now() + interval '3 days' where workspace_id = $1",
    [workspaceId],
  );
  await artist.reload();
  const row = await openDisclosure(artist, "Track pool");
  const takeOut = row.getByRole("button", { name: "Take it out now" });
  await takeOut.click();
  await expect(row.getByRole("status").getByText("Hold the button")).toBeVisible();
  await takeOut.click({ delay: 1200 });
  await expect(row.getByText(/rests for 30 days/)).toBeVisible();
  await expect(row.getByText(/You can put it in again from/)).toBeVisible();
  await listener.reload();
  await expect(listener.getByText("There are no tracks yet.")).toBeVisible();
});

/** Where the sound is that plays on the page now, in seconds. */
const heardAt = (page: Page) =>
  page.locator("audio").evaluateAll((all) => {
    const playing = (all as HTMLAudioElement[]).find((audio) => !audio.paused);
    return playing ? playing.currentTime : null;
  });

test("the artist chooses the short before and after the track goes in", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, {
    ownWorkspace: true,
    secondInstance: true,
  });
  await queryMail(
    `update "user" set email_verified = true
     where id = (select user_id from workspace_member where workspace_id = $1)`,
    [workspaceId],
  );
  await page.setViewportSize(PHONE);
  await page.goto("/tracks/new");
  await page.getByLabel("Title", { exact: true }).fill("Low Tide");
  await page.getByLabel("Genre").fill("Techno");
  await page.getByRole("button", { name: "Create track" }).click();
  await expect(page).toHaveURL(/\/tracks\/[0-9a-f-]{36}$/);
  const trackId = page.url().split("/").at(-1) ?? "";
  await page.locator('input[type="file"]').setInputFiles({
    name: "low-tide.wav",
    mimeType: "audio/wav",
    buffer: pulseWav(120),
  });
  await expect(page.getByRole("slider", { name: "Position in Low Tide" })).toBeVisible();
  // The suite runs no worker. A browser plays a WAV under any name.
  await storeStreamCopy(workspaceId, trackId, pulseWav(120), queryMail);
  await queryMail("update track set highlight_seconds = 60 where id = $1", [trackId]);
  await page.reload();

  const row = await openDisclosure(page, "Track pool");
  const short = row.getByRole("slider", { name: /^The short/ });
  // It starts at the best moment, and stops where 45 seconds still fit.
  await expect(row.getByText("From 1:00 to 1:45")).toBeVisible();
  await short.press("ArrowRight");
  await expect(short).toHaveAttribute("aria-valuetext", "From 1:01 to 1:46");
  await short.press("End");
  await expect(row.getByText("From 1:15 to 2:00")).toBeVisible();

  // Dragged a third of the waveform to the left: 40 seconds earlier.
  const box = (await short.locator("..").boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * 0.8, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * (0.8 - 1 / 3), y, { steps: 5 });
  await page.mouse.up();
  await expect(row.getByText(/^From 0:3[456] to 1:[12]\d$/)).toBeVisible();
  const chosen = Number(await short.inputValue());

  await row.getByRole("button", { name: "Hear the short" }).click();
  await expect.poll(() => heardAt(page)).toBeGreaterThan(chosen);
  expect(await heardAt(page)).toBeLessThan(chosen + 5);
  await shot(page, "short-form-phone");
  // At its end it stops by itself.
  await page.locator("audio").evaluateAll((all, end) => {
    for (const audio of all as HTMLAudioElement[]) if (!audio.paused) audio.currentTime = end;
  }, chosen + 44.5);
  await expect.poll(() => heardAt(page)).toBeNull();
  await expect(row.getByRole("button", { name: "Hear the short" })).toBeVisible();
  // Moving the window stops it too.
  await row.getByRole("button", { name: "Hear the short" }).click();
  await expect.poll(() => heardAt(page)).toBeGreaterThan(chosen);
  await short.press("ArrowRight");
  await expect.poll(() => heardAt(page)).toBeNull();
  await expect(row.getByRole("button", { name: "Hear the short" })).toBeVisible();
  await short.press("ArrowLeft");

  // Error state: what was chosen stays when the rights are missing.
  await row.getByRole("button", { name: "Put in the pool" }).click();
  await expect(row.getByText("This field is required.")).toBeVisible();
  await expect(short).toHaveValue(String(chosen));
  await row.getByRole("checkbox", { name: /I own the rights/ }).check();
  await row.getByRole("button", { name: "Put in the pool" }).click();
  await expect(row.getByText(/Everybody in the pool can hear this track until/)).toBeVisible();
  await expect(short).toHaveValue(String(chosen));

  await short.press("Home");
  await row.getByRole("button", { name: "Save the short" }).click();
  await expect(row.getByText("Saved. New listeners start there now.")).toBeVisible();
  await shot(page, "short-in-phone");
  await page.setViewportSize({ width: 1280, height: 900 });
  await shot(page, "short-in-desktop");
  // "Saved" is about the place that was sent, not about one chosen since.
  await short.press("ArrowRight");
  await expect(row.getByText("Saved. New listeners start there now.")).toBeHidden();
  await page.reload();
  await expect(short).toHaveValue("0");

  await fitsPhone(page);
});
