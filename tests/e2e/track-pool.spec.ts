import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { partLength } from "@/server/domain/listening/heat-map";
import { quietMp3 } from "../support/quiet-mp3";
import { pulseWav } from "./support/audio";
import { openDisclosure } from "./support/disclosure";
import { becomeListener, endFirstDay } from "./support/listener";
import { queryMail } from "./support/mail-database";
import { signInAsNewMember } from "./support/member";
import {
  expectSilence,
  fullTrackAddress,
  inFeed,
  putInFeed,
  soundOf,
  watchSound,
} from "./support/pool-feed";
import { openPoolReports } from "./support/pool-reports";
import { storeStreamCopy } from "./support/stream-copy";

// Runs against the second instance (playwright.config.ts), where the pool is
// open. One story, in order (ADR-0007). Fictional people only.
test.describe.configure({ mode: "serial" });

const PHONE = { width: 390, height: 844 };
/** Set to a folder to keep pictures of the screens. */
const SHOTS = process.env.POOL_SCREENSHOTS;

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
  await watchSound(listener);
  await endFirstDay(await becomeListener(listener, "Mara Voss"), { promised: true });
});
test.afterAll(() => Promise.all([artist.close(), listener.close()]));

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

/** The whole page on a phone, a small phone, a computer, and from right to left. */
async function shotEverywhere(page: Page, name: string) {
  if (!SHOTS) return;
  // So tall that the bars at the top and the bottom cover nothing.
  const height = 3600;
  await page.setViewportSize({ width: PHONE.width, height });
  await shot(page, `${name}-phone`);
  await page.evaluate(() => (document.documentElement.dir = "rtl"));
  await shot(page, `${name}-rtl`);
  await page.evaluate(() => (document.documentElement.dir = "ltr"));
  await page.setViewportSize({ width: 320, height });
  await shot(page, `${name}-small`);
  await page.setViewportSize({ width: 1280, height });
  await shot(page, `${name}-computer`);
  await page.setViewportSize(PHONE);
}

/** Presses "More" on the track, and gives the window. Its name changes with the place in it. */
async function openMore(page: Page, title: string) {
  await inFeed(page, title)
    .getByRole("button", { name: `More for ${title}` })
    .click();
  await expect(page.getByRole("dialog", { name: title })).toBeVisible();
  return page.getByRole("dialog");
}

/** The genres that have a track, in their window. */
async function openGenres(page: Page) {
  await page.getByRole("button", { name: /^(Genre|Techno|Melodic techno)$/ }).click();
  return page.getByRole("dialog", { name: "Pick a genre" });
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

test("the artist puts a track in, after confirming the rights and the rule about AI", async () => {
  await artist.setViewportSize(PHONE);
  await artist.locator('input[type="file"]').setInputFiles({
    name: "night-drive.wav",
    mimeType: "audio/wav",
    buffer: pulseWav(),
  });
  await expect(artist.getByRole("slider", { name: "Position in Night Drive" })).toBeVisible();
  // The suite runs no worker. A browser plays a WAV under any name.
  await storeStreamCopy(workspaceId, trackId, quietMp3(8), queryMail);
  await artist.reload();

  const row = await openDisclosure(artist, "Track pool");
  await expect(row.getByLabel("Main genre")).toHaveValue("melodic_techno");
  await row.getByLabel("Second genre (optional)").selectOption({ label: "Techno" });
  const [tempo, key] = [row.getByLabel("BPM (optional)"), row.getByLabel("Key (optional)")];
  await tempo.fill("12");
  await key.fill("fast");
  await tempo.focus();
  await expect(key).toHaveAccessibleDescription(/We do not know this key/);
  await key.fill("f#m");
  await tempo.focus();
  await expect(key).toHaveAccessibleDescription("Like Am, F# minor or 8A.");
  await row.getByRole("radio", { name: "7 days" }).check();
  await expect(row.getByRole("checkbox", { name: /Listeners may write to me/ })).toBeChecked();
  await expect(row.getByRole("radio", { name: /Ask me each time/ })).toBeChecked();
  await row.getByRole("radio", { name: /Everybody in the pool/ }).check();
  await fitsPhone(artist);
  await artist.setViewportSize(PHONE);
  await shotEverywhere(artist, "artist-form");
  await row.getByRole("button", { name: "Put in the pool" }).click();

  // Error state: no track is that slow. What was typed stays.
  await expect(tempo).toBeFocused();
  await expect(tempo).toHaveAccessibleDescription("From 40 to 250. This number is out of range.");
  await expect(tempo).toHaveValue("12");
  await expect(key).toHaveValue("f#m");
  await tempo.fill("124");
  await row.getByRole("button", { name: "Put in the pool" }).click();

  // Error state: the statement is missing, and what was chosen stays.
  const rights = row.getByRole("checkbox", { name: /I own the rights.*not AI/ });
  await expect(rights).toHaveAccessibleDescription(/AI as a small helper.*is fine/);
  await expect(rights).toBeFocused();
  await expect(row.getByText("This field is required.")).toBeVisible();
  await expect(row.getByLabel("Second genre (optional)")).toHaveValue("techno");
  await expect(row.getByRole("radio", { name: "7 days" })).toBeChecked();
  await expect(row.getByRole("radio", { name: /Everybody in the pool/ })).toBeChecked();
  await rights.check();
  await row.getByRole("button", { name: "Put in the pool" }).click();
  await expect(row.getByText(/Everybody in the pool can hear this track until/)).toBeVisible();
  await expect(row.getByText("Melodic techno · Techno")).toBeVisible();
  await shot(artist, "artist-in");
  // They belong to the track: saving its details later must not empty them.
  const details = await openDisclosure(artist, "Details");
  await expect(details.getByLabel("BPM", { exact: true })).toHaveValue("124");
  await expect(details.getByLabel("Key", { exact: true })).toHaveValue("f#m");
});

test("a listener finds it by genre and hears it", async () => {
  await listener.setViewportSize(PHONE);
  // The sound is made ready before anybody presses Play.
  const asked = listener.waitForResponse((response) =>
    new URL(response.url()).pathname.endsWith("/audio"),
  );
  await listener.goto("/pool");
  const card = inFeed(listener, "Night Drive");
  await expect(card.getByText("Nova Lights")).toBeVisible();
  await expect(card.getByText("Unreleased")).toBeVisible();
  await expect(card.getByText("6 days left")).toBeVisible();
  await expect(card.getByText("124 BPM")).toBeVisible();
  await expect(card.getByText("f#m", { exact: true })).toBeVisible();

  await (await openGenres(listener)).getByRole("link", { name: /^Techno/ }).click();
  await expect(listener).toHaveURL(/genre=techno/);
  await expect((await openGenres(listener)).getByRole("link", { name: /^Techno/ })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await listener.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  await expect(listener.getByRole("dialog")).toHaveCount(0);
  await expect(card).toBeVisible();

  await card.getByRole("button", { name: "Play Night Drive" }).click();
  const answer = await asked;
  expect(answer.ok()).toBe(true);
  expect(new URL(answer.url()).pathname).toMatch(/^\/pool\/tracks\/[0-9a-f-]{36}\/audio$/);
  await expect.poll(async () => (await soundOf(listener))?.at ?? 0).toBeGreaterThan(0.3);
  // Another page of the pool: the sound stops with the page.
  await listener.getByRole("link", { name: "You", exact: true }).click();
  await expect(listener.getByRole("heading", { name: "Listener settings" })).toBeVisible();
  await expectSilence(listener);
  // Back in the feed, the track on the screen is the one that is heard.
  await listener.goBack();
  await expect(card).toBeVisible();
  await expect.poll(async () => (await soundOf(listener))?.at ?? 0).toBeGreaterThan(0.3);
  await card.getByRole("button", { name: "Pause Night Drive" }).click();
  await expectSilence(listener);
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
  const card = inFeed(listener, "Night Drive");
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

  // The whole track, which is a play and three quarters of it. After its end the feed goes on.
  await card.getByRole("button", { name: "Full track" }).click();
  await expect(listener.getByRole("heading", { name: "You're up to date" })).toBeInViewport({
    timeout: 20_000,
  });
  await expectSilence(listener);
  await listener.getByRole("link", { name: "You", exact: true }).click();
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
  // They went on to something else, which the feed reported. One person is no curve.
  await expect(row.getByText("You see it once 10 people are in it. So far: 1.")).toBeVisible();
  await expect(
    row.getByText("You see it once 10 people who went on to the full track are in it. So far: 1."),
  ).toBeVisible();
  expect(await artist.content()).not.toContain("Mara Voss");
  await fitsPhone(artist);
  await artist.setViewportSize(PHONE);
  await shot(artist, "artist-numbers");
});

test("a listener writes from the track, and the artist finds who it was", async () => {
  await listener.setViewportSize(PHONE);
  await listener.goto("/pool");
  const card = inFeed(listener, "Night Drive");
  const open = card.getByRole("button", { name: "Message about Night Drive" });
  await open.click();
  const chat = listener.getByRole("dialog", { name: "Nova Lights" });
  await chat.getByLabel("Message to Nova Lights").fill("The break at two minutes is great.");
  await chat.getByRole("button", { name: "Send" }).click();
  await expect(chat.getByRole("log").getByText("The break at two minutes")).toBeVisible();
  await listener.keyboard.press("Escape");
  await expect(chat).toHaveCount(0);
  await expect(open).toBeFocused();

  // The name comes with the message, and the words are in the chat alone.
  const row = artist.locator("section", {
    has: artist.getByRole("heading", { name: "Track pool" }),
  });
  await artist.reload();
  const writer = row.getByRole("link", { name: "Mara Voss" });
  await expect(writer).toHaveAttribute("href", /^\/pool\/inbox\/[0-9a-f-]{36}$/);
  await expect(row.getByText("The break at two minutes is great.")).toHaveCount(0);
  await fitsPhone(artist);
  await artist.setViewportSize(PHONE);
  await shot(artist, "artist-writers");

  await row.getByRole("button", { name: "Take no messages" }).click();
  await expect(row.getByText("Listeners cannot write to you about this track.")).toBeVisible();
  await listener.reload();
  await expect(card).toBeVisible();
  await expect(open).toHaveCount(0);
  await row.getByRole("button", { name: "Take messages" }).click();
  await expect(row.getByText("Listeners can write to you about this track.")).toBeVisible();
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
  const card = inFeed(listener, "Night Drive");
  await expect(card.getByText("Place 1", { exact: true })).toBeVisible();
  // The same ten for everybody, so nobody takes one out.
  await card.getByRole("button", { name: "More for Night Drive" }).click();
  const more = listener.getByRole("dialog");
  await expect(more.getByRole("button", { name: "Share" })).toBeVisible();
  await expect(more.getByRole("button", { name: /^Not for me/ })).toHaveCount(0);
  await shot(listener, "top-more");
  await listener.keyboard.press("Escape");
  await listener.getByRole("feed").press("ArrowDown");
  await expect(listener.getByRole("heading", { name: "That was the Top 10" })).toBeInViewport();
  await expect(listener.getByText(/^Worked out every hour, the last time/)).toBeVisible();
  await fitsPhone(listener);
  await listener.setViewportSize(PHONE);
  await shot(listener, "top");
  await listener.getByRole("feed").press("Home");
  await (await openGenres(listener)).getByRole("link", { name: /^Techno/ }).click();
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
  // One row for the track, with all they did.
  const mine = listener.getByRole("region", { name: "All your tracks" });
  const history = listener.getByRole("region", { name: "Your history" });
  await expect(mine.getByRole("heading", { name: "Night Drive" })).toHaveCount(1);
  await expect(mine.getByText("I'd play it")).toBeVisible();
  await expect(mine.getByText(/heard to the end$/)).toBeVisible();
  await fitsPhone(listener);
  await listener.setViewportSize(PHONE);
  await shot(listener, "mine");

  await mine.getByRole("link", { name: "Night Drive" }).click();
  await expect(listener).toHaveURL(/\/pool\?track=/);
  const card = inFeed(listener, "Night Drive");
  await expect(card.getByRole("button", { name: /^(Play|Pause) Night Drive$/ })).toBeVisible();

  // A track that is gone, or never was: the same words.
  await listener.goto("/pool?track=7f1d1c4e-2f43-4a59-9d0a-0f4b8a2d6c11");
  await expect(listener.getByText("This track has left the pool.")).toBeVisible();
  // The rest of the pool is there all the same.
  await expect(card.getByRole("button", { name: "Play Night Drive" })).toBeVisible();

  await listener.getByRole("link", { name: "My tracks" }).click();
  const clear = history.getByRole("button", { name: "Clear my history" });
  await expect(history.getByText("the tracks you keep")).toBeVisible();
  await clear.click();
  await expect(history.getByRole("status").getByText("Hold the button")).toBeVisible();
  await clear.click({ delay: 1200 });
  await expect(history.getByText("Nothing to delete.")).toBeVisible();
  await expect(history.getByRole("status").getByText("Your history is deleted.")).toBeVisible();
  // The button went with what it deleted, so the keyboard goes on from the heading.
  await expect(history.getByRole("heading", { name: "Your history" })).toBeFocused();
  await expect(mine.getByText(/heard to the end$/)).toHaveCount(0);
  await mine.getByRole("button", { name: "Take back what you pressed on Night Drive" }).click();
  await expect(mine.getByText("Nothing yet.")).toBeVisible();
  await expect(mine.getByRole("status").getByText("Taken back: Night Drive")).toBeVisible();
  await expect(mine.getByRole("heading", { name: "All your tracks" })).toBeFocused();
  // Back shows the pool as it is now, not as Next.js kept it.
  await listener.goBack();
  const wouldPlay = card.getByRole("button", { name: /I'd play it/ });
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
  const audio = await fullTrackAddress(entry!.id);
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
  const card = inFeed(listener, "Night Drive");
  const more = await openMore(listener, "Night Drive");
  await more.getByRole("button", { name: /^Report/ }).click();
  await expect(more.getByLabel("What is wrong?")).toBeFocused();
  await more.getByLabel("What is wrong?").selectOption({ label: "Something else" });
  await more.getByRole("button", { name: "Send report" }).click();
  // Error state: "Something else" needs words, and the choice stays.
  await expect(more.getByLabel("Tell us more")).toBeFocused();
  await expect(more.getByLabel("What is wrong?")).toHaveValue("other");
  await fitsPhone(listener);
  await listener.setViewportSize(PHONE);
  await shot(listener, "report-form");
  await more.getByLabel("What is wrong?").selectOption({ label: "This sounds made by AI" });
  await more.getByLabel("Tell us more").fill("The voice never takes a breath.");
  await more.getByRole("button", { name: "Send report" }).click();
  const answer = more.getByText("Thank you, your report arrived.");
  await expect(answer).toBeVisible();
  await expect(answer).toBeFocused();
  await more.getByRole("button", { name: "Back" }).click();
  await expect(more.getByText("You reported this already.")).toBeVisible();
  await expect(more.getByRole("button", { name: /^Report/ })).toHaveCount(0);
  await listener.reload();
  await openMore(listener, "Night Drive");
  await expect(more.getByText("You reported this already.")).toBeVisible();
  await listener.keyboard.press("Escape");

  const admin = await openPoolReports(browser);
  const reported = admin.getByRole("article").filter({ hasText: "Night Drive" });
  await expect(reported.getByText("This sounds made by AI")).toBeVisible();
  await expect(reported.getByText("The voice never takes a breath.")).toBeVisible();
  await expect(reported.getByText("How a track sounds proves nothing.")).toBeVisible();
  // It went in after the artist agreed to the rule.
  await expect(reported.getByText("This track went in before the rule")).toHaveCount(0);
  // The report alone took nothing out.
  await expect(reported.getByText("In the pool now")).toBeVisible();
  await fitsPhone(admin);
  await admin.setViewportSize(PHONE);
  await shotEverywhere(admin, "admin-pool");
  await reported.getByRole("button", { name: "Take out of the pool" }).click();
  await expect(reported.getByLabel("Reason for the artist")).toBeFocused();
  await reported.getByLabel("Reason for the artist").fill("AI made most of this track.");
  await reported.getByRole("button", { name: "Take out of the pool" }).click();
  await expect(admin.getByText("No report is waiting.")).toBeVisible();

  await listener.reload();
  await expect(listener.getByText("There are no tracks yet.")).toBeVisible();
  await artist.reload();
  const row = await openDisclosure(artist, "Track pool");
  await expect(row.getByText("Why: AI made most of this track.")).toBeVisible();
  await expect(
    row.getByRole("link", { name: "Do you think this is wrong? Tell us" }),
  ).toBeVisible();
  await expect(row.getByRole("button", { name: "Keep it out" })).toBeVisible();
  await fitsPhone(artist);
  await artist.setViewportSize(PHONE);
  await shot(artist, "artist-removed");
  await expect(row.getByText("The voice never takes a breath.")).toHaveCount(0);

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
    "update pool_entry set ends_at = now() + interval '6 seconds' where workspace_id = $1",
    [workspaceId],
  );
  await listener.goto("/pool");
  const card = inFeed(listener, "Night Drive");
  await card.getByRole("button", { name: "Play Night Drive" }).click();
  await expect(card.getByText("Less than an hour left")).toBeVisible();
  await expect(card.getByText("This track has left the pool.")).toBeVisible({ timeout: 10_000 });
  await expect(card.getByRole("button", { name: /^(Play|Pause) / })).toHaveCount(0);
  await expectSilence(listener);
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

/** An artist of its own on a phone, at a new track of two minutes: long enough to choose the short. */
async function uploadLong(page: Page, title: string) {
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
  await page.getByLabel("Title", { exact: true }).fill(title);
  await page.getByLabel("Genre").fill("Techno");
  await page.getByRole("button", { name: "Create track" }).click();
  await expect(page).toHaveURL(/\/tracks\/[0-9a-f-]{36}$/);
  const trackId = page.url().split("/").at(-1) ?? "";
  await page.locator('input[type="file"]').setInputFiles({
    name: "low-tide.wav",
    mimeType: "audio/wav",
    buffer: pulseWav(120),
  });
  await expect(page.getByRole("slider", { name: `Position in ${title}` })).toBeVisible();
  return { workspaceId, trackId };
}

test("the artist chooses the short before and after the track goes in", async ({ page }) => {
  const { workspaceId, trackId } = await uploadLong(page, "Low Tide");
  // Played before its copy is there: the player goes on with the upload.
  await page.getByRole("button", { name: "Play Low Tide" }).first().click();
  await expect.poll(() => heardAt(page)).toBeGreaterThan(0);
  // The suite runs no worker. A browser plays a WAV under any name.
  await storeStreamCopy(workspaceId, trackId, quietMp3(120), queryMail);
  await queryMail("update track set highlight_seconds = 60 where id = $1", [trackId]);
  await page.getByRole("link", { name: "Tracks", exact: true }).first().click();
  await expect(page).toHaveURL(/\/tracks$/);
  await page.getByRole("link", { name: "Low Tide" }).first().click();
  const row = await openDisclosure(page, "Track pool");
  const short = row.getByRole("slider", { name: /^The short/ });
  await row.getByRole("button", { name: "Hear the short" }).click();
  await expect(row.getByRole("button", { name: "Stop" })).toBeVisible();
  await expect.poll(() => heardAt(page)).toBeGreaterThan(60);
  await row.getByRole("button", { name: "Stop" }).click();
  await expect.poll(() => heardAt(page)).toBeNull();
  await page.reload();
  await openDisclosure(page, "Track pool");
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

  // Error state: what was chosen stays when the statement is missing.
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

test("a track that few people heard goes in again at once, one time", async ({ page }) => {
  const { workspaceId, trackId } = await uploadLong(page, "Slow Tide");
  // The suite runs no worker. A browser plays a WAV under any name.
  await storeStreamCopy(workspaceId, trackId, quietMp3(120), queryMail);
  await page.reload();
  const row = await openDisclosure(page, "Track pool");
  const short = row.getByRole("slider", { name: /^The short/ });
  const rights = row.getByRole("checkbox", { name: /I own the rights/ });
  await row.getByLabel("Main genre").selectOption({ label: "House" });
  await row.getByRole("checkbox", { name: /Listeners may write to me/ }).uncheck();
  await row.getByRole("radio", { name: /^Nobody/ }).check();
  await short.press("Home");
  for (let second = 1; second <= 3; second += 1) await short.press("ArrowRight");
  await rights.check();
  await row.getByRole("button", { name: "Put in the pool" }).click();
  await expect(row.getByText(/Everybody in the pool can hear this track until/)).toBeVisible();

  /** The time of the stay that runs is over by itself, and the hourly job said so. */
  const timeIsOver = async () => {
    await queryMail(
      `update pool_entry set starts_at = now() - interval '14 days', ends_at = now() - interval '1 minute'
       where track_id = $1 and ends_at > now()`,
      [trackId],
    );
    await queryMail(
      `insert into pool_notification (user_id, kind, entry_id, workspace_id)
       select member.user_id, 'time_over', entry.id, entry.workspace_id
       from pool_entry entry
       join workspace_member member on member.workspace_id = entry.workspace_id
       where entry.track_id = $1
       order by entry.starts_at desc limit 1
       on conflict do nothing`,
      [trackId],
    );
  };
  await timeIsOver();
  await page.goto("/pool/inbox?show=notifications");
  await expect(page.getByText("The time of Slow Tide in the pool is over.")).toBeVisible();
  await expect(page.getByText(/^Fewer than 5 people played it/)).toBeVisible();
  await fitsPhone(page);
  await shotEverywhere(page, "notice");
  await page.getByRole("link", { name: "Put it in again" }).click();

  // The part about the pool is open, and the form is as it was filled in last time.
  await expect(row.getByText(/^Nobody played it this time/)).toBeVisible();
  await expect(row.getByText(/Try another 45 seconds.*Last time they began at 0:03/)).toBeVisible();
  await expect(row.getByLabel("Main genre")).toHaveValue("house");
  await expect(row.getByRole("checkbox", { name: /Listeners may write to me/ })).not.toBeChecked();
  await expect(row.getByRole("radio", { name: /^Nobody/ })).toBeChecked();
  await expect(short).toHaveValue("3");
  await expect(rights).not.toBeChecked();
  await fitsPhone(page);
  await shotEverywhere(page, "again-form");

  // Error state: the statement is asked again, and the new place of the short stays.
  await short.press("End");
  await row.getByRole("button", { name: "Put it in again" }).click();
  await expect(row.getByText("This field is required.")).toBeVisible();
  await expect(short).toHaveValue("75");
  await rights.check();
  await row.getByRole("button", { name: "Put it in again" }).click();
  await expect(row.getByText(/Everybody in the pool can hear this track until/)).toBeVisible();
  await expect(short).toHaveValue("75");

  // One time: after the second chance it rests, and no notice offers it.
  await timeIsOver();
  await page.goto("/pool/inbox?show=notifications");
  await expect(page.getByText("The time of Slow Tide in the pool is over.")).toHaveCount(2);
  await expect(page.getByRole("link", { name: "Put it in again" })).toHaveCount(0);
  await page.goto(`/tracks/${trackId}`);
  await openDisclosure(page, "Track pool");
  await expect(row.getByText(/rests for 30 days/)).toBeVisible();
  await expect(row.getByRole("button", { name: "Put it in again" })).toHaveCount(0);
  await shot(page, "again-rests");
});

test("an artist sees where people stop, by eye, by key and as text", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, {
    ownWorkspace: true,
    secondInstance: true,
  });
  // The pool is there only for a confirmed address, also once the track has left.
  await queryMail(
    `update "user" set email_verified = true
     where id = (select user_id from workspace_member where workspace_id = $1)`,
    [workspaceId],
  );
  const { entryId, trackId } = await putInFeed(workspaceId, {
    title: "Long Shadow",
    seconds: 200,
    clipStart: 60,
  });
  // 24 people, of whom more than half leave within four seconds of the short, and 12 went on.
  const short = Array.from({ length: 45 }, (_, second) =>
    second < 8 ? 24 : second < 20 ? 22 : second < 23 ? 22 - (second - 19) * 4 : second < 40 ? 9 : 8,
  );
  const partMs = partLength(200_000);
  const full = Array.from({ length: Math.ceil(200_000 / partMs) }, (_, at) => {
    const second = ((at + 0.5) * partMs) / 1000;
    return second < 60 ? 3 : second < 130 ? 12 : second < 160 ? 7 : 4;
  });
  for (const [kind, startMs, listeners, heard] of [
    ["short", 60_000, 24, short],
    ["full", 0, 12, full],
  ]) {
    await queryMail(
      `insert into pool_curve (entry_id, workspace_id, kind, audio_id, start_ms, listeners, heard)
       select entry.id, entry.workspace_id, $2, audio.id, $3, $4, $5
       from pool_entry entry join track_audio audio on audio.track_id = entry.track_id
       where entry.id = $1`,
      [entryId, kind, startMs, listeners, heard],
    );
  }
  await page.goto(`/tracks/${trackId}`);
  const row = await openDisclosure(page, "Track pool");
  await expect(row.getByRole("heading", { name: "Where people stop" })).toBeVisible();
  await expect(
    row.getByText("More people stop between 1:20 and 1:24 than anywhere else: 13 of 24."),
  ).toBeVisible();
  const curve = row.getByRole("slider", { name: "How many people heard each part of the short" });
  await curve.focus();
  await curve.press("End");
  await curve.press("ArrowLeft");
  await expect(curve).toHaveAttribute("aria-valuetext", "1:43: 8 of 24 people heard this");
  await expect(row.getByText("1:43: 8 of 24 people heard this", { exact: true })).toBeVisible();
  const box = (await curve.boundingBox())!;
  await page.mouse.move(box.x + 1, box.y + box.height / 2);
  await expect(curve).toHaveAttribute("aria-valuetext", "1:00: 24 of 24 people heard this");
  await curve.blur();
  await page.mouse.move(0, 0);
  await row.getByText("Read it as text").first().click();
  await expect(row.getByRole("listitem").filter({ hasText: "1:20: " })).toBeVisible();
  await fitsPhone(page);
  await shotEverywhere(page, "stops-text");
  await row.getByText("Read it as text").first().click();
  await shotEverywhere(page, "stops");

  // A stay that is over, with too few people: nothing waits for more of them.
  await queryMail("update pool_curve set listeners = 9 where entry_id = $1", [entryId]);
  await page.reload();
  await expect(row.getByText(/^You see it once 10 people are in it/)).toBeVisible();
  await shot(page, "stops-few");
  await queryMail("update pool_entry set closed_at = now() where id = $1", [entryId]);
  await page.reload();
  await openDisclosure(page, "Track pool");
  await expect(row.getByRole("heading", { name: "The last time in the pool" })).toBeVisible();
  await expect(row.getByRole("heading", { name: "Where people stop" })).toHaveCount(0);
});
