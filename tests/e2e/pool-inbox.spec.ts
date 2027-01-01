import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { openPoolReports } from "./support/pool-reports";
import { quietMp3 } from "../support/quiet-mp3";
import { pulseWav } from "./support/audio";
import { openDisclosure } from "./support/disclosure";
import { becomeListener } from "./support/listener";
import { queryMail } from "./support/mail-database";
import { signInAsNewMember } from "./support/member";
import { inFeed, openFeed, soundOf, watchSound } from "./support/pool-feed";
import { storeStreamCopy } from "./support/stream-copy";

// Runs against the second instance (playwright.config.ts), where the pool is
// open. One talk between a listener and an artist, in order (ADR-0008).
// Fictional people only.
test.describe.configure({ mode: "serial" });

const PHONE = { width: 390, height: 844 };
const COMPUTER = { width: 1280, height: 900 };
/** Set to a folder to keep pictures of the screens. */
const SHOTS = process.env.POOL_SCREENSHOTS;
/** An open chat asks every 5 seconds. */
const ARRIVES = { timeout: 12_000 };

let artist: Page;
let listener: Page;
let workspaceId: string;
let trackId: string;
let listenerId: string;
let chatId: string;

test.beforeAll(async ({ browser }) => {
  [artist, listener] = await Promise.all([browser.newPage(), browser.newPage()]);
  ({ workspaceId } = await signInAsNewMember(artist, {
    ownWorkspace: true,
    secondInstance: true,
    emailVerified: true,
  }));
  await queryMail("insert into artist_profile (workspace_id, display_name) values ($1, $2)", [
    workspaceId,
    "Nova Lights",
  ]);
  await watchSound(listener);
  await becomeListener(listener, "Mara Voss");
  const [owner] = await queryMail<{ id: string }>(
    `select user_id as id from listener_profile where public_name = 'Mara Voss'
     order by created_at desc limit 1`,
  );
  listenerId = owner!.id;

  // The suite runs no worker, and a browser plays a WAV under any name. Long
  // enough to play through a whole talk.
  await artist.goto("/tracks/new");
  await artist.getByLabel("Title", { exact: true }).fill("Glass Harbour");
  await artist.getByLabel("Genre").fill("Techno");
  await artist.getByRole("button", { name: "Create track" }).click();
  await expect(artist).toHaveURL(/\/tracks\/[0-9a-f-]{36}$/);
  trackId = artist.url().split("/").at(-1) ?? "";
  await artist
    .locator('input[type="file"]')
    .setInputFiles({ name: "glass-harbour.wav", mimeType: "audio/wav", buffer: pulseWav(90) });
  await expect(artist.getByRole("slider", { name: "Position in Glass Harbour" })).toBeVisible();
  await storeStreamCopy(workspaceId, trackId, quietMp3(90), queryMail);
  await artist.reload();
  const row = await openDisclosure(artist, "Track pool");
  await row.getByRole("checkbox", { name: /I own the rights/ }).check();
  await row.getByRole("button", { name: "Put in the pool" }).click();
  await expect(row.getByText("Listeners can write to you about this track.")).toBeVisible();
});
test.afterAll(async () => {
  // Another spec begins with an empty pool.
  await queryMail("delete from pool_entry where workspace_id = $1", [workspaceId]);
  await Promise.all([artist.close(), listener.close()]);
});

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const [size, viewport] of Object.entries({ phone: PHONE, computer: COMPUTER })) {
    await page.setViewportSize(viewport);
    await page.screenshot({ path: `${SHOTS}/${name}-${size}.png` });
  }
  await page.setViewportSize(PHONE);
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
    // A sheet and the messages in it scroll by themselves, so the page does not know.
    for (const box of await page.locator('[role="dialog"], [role="log"]').all()) {
      const over = await box.evaluate((element) => element.scrollWidth - element.clientWidth);
      expect(over, dir).toBeLessThanOrEqual(0);
    }
  }
  await page.evaluate(() => (document.documentElement.dir = "ltr"));
  await page.setViewportSize(PHONE);
}

/** In the tab bar on a phone, and in the sidebar on a computer. */
const inboxLink = (page: Page) =>
  page.getByRole("navigation", { name: "Pool", exact: true }).getByRole("link", { name: /^Inbox/ });
const countMessages = async () => {
  const [row] = await queryMail<{ count: number }>(
    "select count(*)::int as count from pool_message where workspace_id = $1",
    [workspaceId],
  );
  return row!.count;
};

test("an empty inbox says how a chat begins, also to an artist who never listened", async () => {
  await listener.setViewportSize(PHONE);
  await listener.goto("/pool/inbox");
  await expect(listener.getByRole("heading", { name: "Inbox", level: 1 })).toBeVisible();
  await expect(listener.getByText(/^No messages yet\. Press "Message"/)).toBeVisible();
  await expect(inboxLink(listener)).toHaveText("Inbox");
  await fitsPhone(listener);
  await shot(listener, "empty-messages");
  await listener.getByRole("link", { name: "Notifications" }).click();
  await expect(listener).toHaveURL(/show=notifications/);
  await expect(listener.getByText(/^Nothing new\./)).toBeVisible();
  await shot(listener, "empty-notifications");

  await artist.goto("/pool/inbox");
  await expect(artist.getByText(/Listeners can write to you from your tracks/)).toBeVisible();
});

test("a listener writes three messages while the track plays, and then waits", async () => {
  await listener.goto("/pool");
  const card = inFeed(listener, "Glass Harbour");
  await card.getByRole("button", { name: "Play Glass Harbour" }).click();
  const playing = async () => (await soundOf(listener))?.at ?? -1;
  await expect.poll(playing).toBeGreaterThan(0.3);
  const before = await playing();

  await card.getByRole("button", { name: "Message about Glass Harbour" }).click();
  const chat = listener.getByRole("dialog", { name: "Nova Lights" });
  const field = chat.getByLabel("Message to Nova Lights");
  await expect(field).toBeFocused();
  await expect(chat.getByText(/They do not see your email address/)).toBeVisible();
  await shot(listener, "first-message");
  await chat.getByRole("button", { name: "Great track!" }).click();
  await expect(field).toHaveValue("Great track!");
  await expect(field).toBeFocused();
  await listener.keyboard.press("Enter");
  const log = chat.getByRole("log", { name: "Messages with Nova Lights" });
  await expect(log.getByText("Great track!")).toBeVisible();
  await expect(log.getByText("About Glass Harbour")).toBeVisible();
  await expect(field).toHaveValue("");
  await expect(field).toBeFocused();

  // Too long: nothing is sent, and the words stay.
  await field.evaluate((area: HTMLTextAreaElement) => area.removeAttribute("maxlength"));
  await field.fill("a".repeat(501));
  await chat.getByRole("button", { name: "Send" }).click();
  await expect(chat.getByText("Use at most 500 characters.")).toBeVisible();
  await expect(field).toHaveValue("a".repeat(501));

  await field.fill("The break at two minutes is great.");
  await listener.keyboard.press("Enter");
  await expect(log.getByText("The break at two minutes")).toBeVisible();
  await field.fill("Is it signed already?");
  const third = listener.waitForRequest((request) => request.method() === "POST");
  await listener.keyboard.press("Enter");
  const wait = chat.getByText("You sent 3 messages. You can write again when Nova Lights answers.");
  await expect(wait).toBeVisible();
  await expect(wait).toBeFocused();
  await expect(field).toHaveCount(0);
  await fitsPhone(listener);
  await shot(listener, "limit-reached");
  // Nothing of this touched what plays.
  expect(await playing()).toBeGreaterThan(before);

  // The page takes the field away; the server refuses a fourth one by itself.
  expect(await countMessages()).toBe(3);
  const again = await third;
  const headers = Object.entries(await again.allHeaders());
  const send = async (body: string) => {
    const answer = await listener.request.post(again.url(), {
      headers: Object.fromEntries(headers.filter(([name]) => !/^:|^content-length$/.test(name))),
      data: body,
    });
    return answer.text();
  };
  const body = again.postData() ?? "";
  // The same press again, as after a lost answer: it is there already.
  expect(await send(body)).toContain('"ok":true');
  expect(await countMessages()).toBe(3);
  const another = body.replace(/("id":")[0-9a-f-]{36}/, `$1${randomUUID()}`);
  expect(another).not.toBe(body);
  expect(await send(another)).toContain('"code":"wait"');
  expect(await countMessages()).toBe(3);
});

test("the artist reads and answers, and the answer arrives by itself", async () => {
  await artist.setViewportSize(PHONE);
  await artist.goto(`/tracks/${trackId}`);
  const row = await openDisclosure(artist, "Track pool");
  await expect(row.getByRole("link", { name: "Mara Voss" })).toBeVisible();

  await artist.goto("/pool/inbox");
  await expect(inboxLink(artist)).toHaveAccessibleName(/3 new/);
  const chatRow = artist.getByRole("listitem").filter({ hasText: "Mara Voss" });
  await expect(chatRow.getByText("Is it signed already?")).toBeVisible();
  await expect(chatRow.getByText("Producer")).toBeVisible();
  await fitsPhone(artist);
  await shot(artist, "inbox-messages");
  await chatRow.getByRole("link").click();
  await expect(artist).toHaveURL(/\/pool\/inbox\/[0-9a-f-]{36}$/);
  chatId = artist.url().split("/").at(-1) ?? "";
  await expect(artist.getByRole("heading", { name: "Mara Voss", level: 1 })).toBeVisible();
  // Read, without a new page.
  await expect(inboxLink(artist)).toHaveAccessibleName("Inbox");
  // The list that the browser kept says so too.
  await artist.goBack();
  await expect(artist).toHaveURL(/\/pool\/inbox$/);
  await expect(chatRow.getByText("Is it signed already?")).toBeVisible();
  await expect(chatRow.getByText(/new$/)).toHaveCount(0);
  await artist.goForward();
  // Without a connection it cannot be read again, and stays as it was.
  await artist.context().setOffline(true);
  await artist.goBack();
  await artist.waitForTimeout(1000);
  await expect(chatRow.getByText("Is it signed already?")).toBeVisible();
  await artist.goForward();
  await artist.context().setOffline(false);

  await artist.getByLabel("Message to Mara Voss").fill("Not yet. Do you know a label?");
  await artist.getByRole("button", { name: "Send" }).click();
  await expect(artist.getByRole("log").getByText("Do you know a label?")).toBeVisible();

  const chat = listener.getByRole("dialog", { name: "Nova Lights" });
  await expect(chat.getByRole("log").getByText("Do you know a label?")).toBeVisible(ARRIVES);
  await chat.getByLabel("Message to Nova Lights").fill("I can ask one.\nThey like this sound.");
  await chat.getByRole("button", { name: "Send" }).click();
  await expect(chat.getByRole("log").getByText("They like this sound.")).toBeVisible();
  await expect(chat.getByRole("log").getByText("About Glass Harbour")).toHaveCount(1);
  await expect(artist.getByRole("log").getByText("They like this sound.")).toBeVisible(ARRIVES);
  await fitsPhone(artist);
  await shot(listener, "talk-over-a-track");
  await shot(artist, "talk");
});

test("the artist sees the address after the button only, and can save the listener", async () => {
  await listener.goto(`/pool/inbox/${chatId}`);
  await expect(artist.getByRole("link", { name: /@/ })).toHaveCount(0);
  await listener.getByRole("button", { name: "Options" }).click();
  await listener.getByRole("button", { name: "Share my email address" }).click();
  await expect(listener.getByText("Nova Lights can see your email address now.")).toBeVisible();
  await expect(listener.getByRole("button", { name: "Options" })).toBeFocused();

  await expect(artist.getByRole("link", { name: /@/ })).toHaveAttribute(
    "href",
    /^mailto:/,
    ARRIVES,
  );
  await artist.getByRole("button", { name: "Options" }).click();
  await fitsPhone(artist);
  // The field stays in the box of the chat, under everything the menu shows.
  const main = artist.getByRole("main");
  const lower = async (locator: Locator) => {
    const box = await locator.boundingBox();
    return box!.y + box!.height;
  };
  expect(await lower(main.getByRole("button", { name: "Send" }))).toBeLessThan(
    await lower(main.getByRole("log").locator("..")),
  );
  await shot(artist, "options");
  await artist.getByRole("button", { name: "Save as a contact" }).click();
  await expect(artist.getByText("Mara Voss is in your contacts now.")).toBeVisible();
  await artist.getByRole("button", { name: "Options" }).click();
  await expect(artist.getByRole("link", { name: "Open the contact" })).toHaveAttribute(
    "href",
    /^\/contacts\//,
  );

  await listener.getByRole("link", { name: "Listener account", exact: true }).click();
  const shown = listener.getByRole("region", { name: "Artists who see your email address" });
  await expect(shown.getByRole("link", { name: "Nova Lights" })).toBeVisible();
  await fitsPhone(listener);
  await shot(listener, "settings-shown");
  await shown.getByRole("button", { name: "Stop showing my address to Nova Lights" }).click();
  await expect(shown.getByText("No artist sees your email address.")).toBeVisible();
  await expect(artist.getByRole("link", { name: /@/ })).toHaveCount(0, ARRIVES);
});

test("a message is reported, and the admin reads it with what came just before", async ({
  browser,
}) => {
  await artist.goto(`/pool/inbox/${chatId}`);
  await artist.getByRole("button", { name: "Options" }).click();
  await artist.getByRole("button", { name: "Report a message" }).click();
  await artist
    .getByRole("button", { name: /^Report the message that begins with: I can ask one/ })
    .click();
  await artist.getByLabel("What is wrong?").selectOption({ label: "It is misleading or spam" });
  await fitsPhone(artist);
  await shot(artist, "report");
  await artist.getByRole("button", { name: "Send report" }).click();
  await expect(artist.getByText("Thank you, your report arrived.")).toBeVisible();

  const admin = await openPoolReports(browser);
  const reported = admin.getByRole("article").filter({ hasText: "Message from a listener" });
  await expect(reported.getByText("They like this sound.")).toBeVisible();
  await expect(reported.getByText("Great track!")).toBeVisible();
  await fitsPhone(admin);
  await shot(admin, "admin-report");
  await reported.getByRole("button", { name: "Delete the message" }).click();
  // The answer empties the form: what is typed before it would be gone.
  await expect(reported.getByLabel("Reason for whoever wrote it")).toBeFocused();
  await reported.getByLabel("Reason for whoever wrote it").fill("It is an advert.");
  await reported.getByRole("button", { name: "Delete the message" }).click();
  await expect(admin.getByText("No report is waiting.")).toBeVisible();
  await admin.close();

  await artist.reload();
  await expect(artist.getByText("LinkTrack deleted this message.")).toBeVisible();
  await expect(artist.getByText("They like this sound.")).toHaveCount(0);
});

test("a block ends the talk for both, and only one of them can undo it", async () => {
  await listener.goto(`/pool/inbox/${chatId}`);
  await expect(listener.getByLabel("Message to Nova Lights")).toBeVisible();
  await artist.getByRole("button", { name: "Options" }).click();
  await artist.getByRole("button", { name: "Block", exact: true }).click();
  await expect(artist.getByText("You blocked Mara Voss. Unblock them")).toBeVisible();
  await expect(artist.getByLabel("Message to Mara Voss")).toHaveCount(0);
  await expect(listener.getByText("You cannot write here any more.")).toBeVisible(ARRIVES);
  await expect(listener.getByLabel("Message to Nova Lights")).toHaveCount(0);
  await shot(artist, "blocked-by-you");
  await shot(listener, "blocked");

  await listener.getByRole("button", { name: "Options" }).click();
  await expect(listener.getByRole("button", { name: "Unblock" })).toHaveCount(0);
  await artist.getByRole("button", { name: "Options" }).click();
  await artist.getByRole("button", { name: "Unblock" }).click();
  await expect(artist.getByLabel("Message to Mara Voss")).toBeVisible();
  await expect(listener.getByLabel("Message to Nova Lights")).toBeVisible(ARRIVES);
});

test("a message whose answer is lost is there once, and nothing says that it failed", async () => {
  const before = await countMessages();
  const words = "Here is the label I mean.";
  // It reaches the server, and the page never hears of it.
  await artist.route("**/pool/inbox/*", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await route.fetch();
    await route.abort();
  });
  const field = artist.getByLabel("Message to Mara Voss");
  await field.fill(words);
  const lost = artist.waitForEvent("requestfailed", (request) => request.method() === "POST");
  await artist.getByRole("button", { name: "Send" }).click();
  await lost;
  await artist.unroute("**/pool/inbox/*");
  await expect(artist.getByRole("log").getByText(words)).toBeVisible(ARRIVES);
  await expect(field).toHaveValue("");
  await expect(artist.getByText("That was not sent.")).toHaveCount(0);
  expect(await countMessages()).toBe(before + 1);
});

test("words stay when the chat is closed while a message fails, and go out once", async () => {
  const before = await countMessages();
  const words = "I play on Friday.";
  await listener.goto("/pool");
  const card = inFeed(listener, "Glass Harbour");
  const open = card.getByRole("button", { name: "Message about Glass Harbour" });
  await open.click();
  const chat = listener.getByRole("dialog", { name: "Nova Lights" });
  const field = chat.getByLabel("Message to Nova Lights");
  await field.fill(words);
  let fail = () => {};
  const closed = new Promise<void>((resolve) => (fail = resolve));
  await listener.route("**/pool", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await closed;
    await route.abort();
  });
  const sent = listener.waitForRequest((request) => request.method() === "POST");
  await chat.getByRole("button", { name: "Send" }).click();
  await sent;
  await chat.getByRole("button", { name: "Close" }).click();
  await expect(chat).toHaveCount(0);
  const failed = listener.waitForEvent("requestfailed", (request) => request.method() === "POST");
  fail();
  await failed;
  await listener.unroute("**/pool");
  await open.click();
  await expect(field).toHaveValue(words);
  await chat.getByRole("button", { name: "Send" }).click();
  await expect(chat.getByRole("log").getByText(words)).toHaveCount(1);
  await expect(field).toHaveValue("");
  expect(await countMessages()).toBe(before + 1);
  await listener.keyboard.press("Escape");
});

test("the newest message stays in view when the messages or the room for them change", async () => {
  await artist.setViewportSize(PHONE);
  const log = artist.getByRole("log");
  const newest = log.getByText("I play on Friday.");
  /** Like a font that arrives late: every line takes more room, and the box stays as it is. */
  const grow = (andScrollUp = false) =>
    log.evaluate((box, up) => {
      if (up) box.scrollTop = 0;
      for (const words of box.querySelectorAll("p")) words.style.lineHeight = "4rem";
    }, andScrollUp);
  const away = () => log.evaluate((box) => box.scrollHeight - box.clientHeight - box.scrollTop);

  await artist.goto(`/pool/inbox/${chatId}`);
  await expect(newest).toBeInViewport();
  await grow();
  await expect.poll(away).toBeLessThan(2);
  await expect(newest).toBeInViewport();

  // The browser tells of an earlier scroll when there is less room already.
  await artist.goto(`/pool/inbox/${chatId}`);
  await expect(newest).toBeInViewport();
  await log.evaluate(async (box) => {
    box.style.maxHeight = "200px";
    box.dispatchEvent(new Event("scroll"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    box.style.maxHeight = "160px";
  });
  await expect.poll(away).toBeLessThan(2);
  await expect(newest).toBeInViewport();

  // A phone turned to its side: less room, and the older messages are shorter.
  await artist.goto(`/pool/inbox/${chatId}`);
  await expect(newest).toBeInViewport();
  await log.evaluate((box) => {
    box.style.maxHeight = "160px";
    for (const words of [...box.querySelectorAll("p")].slice(0, -2)) words.style.lineHeight = "0";
  });
  await artist.evaluate(() => new Promise((done) => setTimeout(done, 300)));
  expect(await away()).toBeLessThan(2);

  // The address of the other person takes room above the messages, in the same
  // moment as the chat is there anew.
  await artist.setViewportSize({ width: 390, height: 640 });
  await artist.goto(`/pool/inbox/${chatId}`);
  await expect(newest).toBeInViewport();
  const room = () => log.evaluate((box) => box.clientHeight);
  const before = await room();
  await listener.goto(`/pool/inbox/${chatId}`);
  const options = listener.getByRole("button", { name: "Options" });
  await options.click();
  await listener.getByRole("button", { name: "Share my email address" }).click();
  await expect(artist.getByRole("link", { name: /@/ })).toBeVisible(ARRIVES);
  expect(await room()).toBeLessThan(before);
  await expect.poll(away).toBeLessThan(2);
  await expect(newest).toBeInViewport();
  await expect(options).toHaveAttribute("aria-expanded", "false");
  await options.click();
  await listener.getByRole("button", { name: "Stop sharing" }).click();
  await expect(artist.getByRole("link", { name: /@/ })).toHaveCount(0, ARRIVES);

  // Who scrolls up stays there, even when the messages grow in the same moment.
  await grow(true);
  await artist.evaluate(() => new Promise((done) => setTimeout(done, 300)));
  expect(await log.evaluate((box) => box.scrollTop)).toBe(0);
});

test("a new message waits below for somebody who reads further up", async () => {
  await artist.goto(`/pool/inbox/${chatId}`);
  await artist.setViewportSize({ width: 320, height: 480 });
  const log = artist.getByRole("log");
  await expect(log.getByText("I play on Friday.")).toBeInViewport();
  await log.evaluate((box) => (box.scrollTop = 0));
  await listener.goto(`/pool/inbox/${chatId}`);
  await listener.getByLabel("Message to Nova Lights").fill("Are you there?");
  await listener.getByRole("button", { name: "Send" }).click();
  const below = artist.getByRole("button", { name: "New message" });
  await expect(below).toBeVisible(ARRIVES);
  expect(await log.evaluate((box) => box.scrollTop)).toBe(0);
  const unread = async () => {
    const [row] = await queryMail<{ unread: boolean }>(
      "select last_message_at > artist_read_at as unread from pool_chat where id = $1",
      [chatId],
    );
    return row!.unread;
  };
  expect(await unread()).toBe(true);
  await below.click();
  await expect(log.getByText("Are you there?")).toBeInViewport();
  await expect(below).toHaveCount(0);
  await expect.poll(unread).toBe(false);
  await artist.setViewportSize(PHONE);
});

test("somebody signed out meanwhile hears so, and goes on after signing in", async () => {
  const cookies = await listener.context().cookies();
  await listener.context().clearCookies();
  await expect(listener.getByText("You are signed out. Sign in again")).toBeVisible(ARRIVES);
  await expect(listener.getByRole("log").getByText("Are you there?")).toBeVisible();
  const field = listener.getByLabel("Message to Nova Lights");
  await field.fill("One more thing.");
  await listener.getByRole("button", { name: "Send" }).click();
  await expect(listener.getByText("You are signed out, so that was not sent.")).toBeVisible();
  await expect(field).toHaveValue("One more thing.");
  await listener.context().addCookies(cookies);
  await listener.getByRole("button", { name: "Send" }).click();
  await expect(listener.getByRole("log").getByText("One more thing.")).toBeVisible();
  await expect(listener.getByText("You are signed out.")).toHaveCount(0);
  // The number on a page that stays open: the artist reads the chat, so nothing is new here.
  await expect(inboxLink(listener)).toHaveText("Inbox");
});

test("works by keyboard alone on a small phone, and without motion for who wants none", async () => {
  // Three messages went out, so the next one waits for an answer. After it the
  // artist looks at something else, and what comes stays new.
  await artist.getByLabel("Message to Mara Voss").fill("See you on Friday.");
  await artist.getByRole("button", { name: "Send" }).click();
  await expect(artist.getByRole("log").getByText("See you on Friday.")).toBeVisible();
  await artist.goto("/pool/inbox");

  await listener.emulateMedia({ reducedMotion: "reduce" });
  await listener.setViewportSize({ width: 320, height: 700 });
  await openFeed(listener, "/pool");
  const card = inFeed(listener, "Glass Harbour");
  const open = card.getByRole("button", { name: "Message about Glass Harbour" });
  await open.focus();
  await listener.keyboard.press("Enter");
  const chat = listener.getByRole("dialog", { name: "Nova Lights" });
  const field = chat.getByLabel("Message to Nova Lights");
  await expect(field).toBeFocused();
  // A colour that fades is no motion.
  const moving = await listener.evaluate(() =>
    document
      .getAnimations()
      .filter(({ playState }) => playState === "running")
      .map((one) => (one instanceof CSSTransition ? one.transitionProperty : "animation"))
      .filter((what) => !/color|shadow|fill|stroke/.test(what)),
  );
  expect(moving).toEqual([]);

  /** Presses Tab, or Shift+Tab, until this has the focus. */
  const goTo = async (name: string, key: "Tab" | "Shift+Tab" = "Tab") => {
    const target = chat.getByRole("button", { name, exact: true });
    for (let press = 0; press < 12; press += 1) {
      if (await target.evaluate((button) => button === document.activeElement)) return;
      await listener.keyboard.press(key);
    }
    await expect(target).toBeFocused();
  };
  await goTo("Options", "Shift+Tab");
  await listener.keyboard.press("Enter");
  await goTo("Share my email address");
  await fitsPhone(listener);
  await listener.keyboard.press("Enter");
  await expect(chat.getByRole("button", { name: "Options" })).toBeFocused();
  await expect(chat.getByText("Nova Lights can see your email address now.")).toBeVisible();
  await listener.keyboard.press("Enter");
  await goTo("Stop sharing");
  await listener.keyboard.press("Enter");
  await expect(
    chat.getByText(/does not show Nova Lights your email address any more/),
  ).toBeVisible();

  // The messages scroll, so they take the focus as well.
  await listener.keyboard.press("Tab");
  await expect(chat.getByRole("log")).toBeFocused();
  await listener.keyboard.press("Tab");
  await expect(field).toBeFocused();
  await listener.keyboard.type("Sent without a mouse.");
  await goTo("Send");
  await listener.keyboard.press("Enter");
  await expect(chat.getByRole("log").getByText("Sent without a mouse.")).toBeVisible();
  await listener.keyboard.press("Escape");
  await expect(chat).toHaveCount(0);
  await expect(open).toBeFocused();
  await listener.emulateMedia({ reducedMotion: null });
  await listener.setViewportSize(PHONE);
});

test("the artist's own data has the chat, also without a listener side", async () => {
  await artist.goto("/pool/inbox");
  await expect(artist.getByRole("link", { name: "Download my data" })).toHaveAttribute(
    "href",
    "/pool/my-data",
  );
  const mine = await artist.request.get("/pool/my-data");
  expect(mine.status()).toBe(200);
  expect(await mine.json()).toMatchObject({
    listener: null,
    chats: [],
    chatsWithListeners: [{ listener: "Mara Voss", role: "producer" }],
  });
  const theirs = await listener.request.get("/pool/my-data");
  expect(await theirs.json()).toMatchObject({
    chats: [{ artist: "Nova Lights" }],
    chatsWithListeners: [],
  });
});

test("a chat of others looks like one that does not exist", async ({ browser }) => {
  const stranger = await browser.newPage();
  await becomeListener(stranger, "Ivo Brandt");
  const NOBODYS = "7f1d1c4e-2f43-4a59-9d0a-0f4b8a2d6c11";
  const read = async (id: string) => {
    const answer = await stranger.request.get(`/pool/inbox/${id}/messages`);
    return [answer.status(), await answer.text()];
  };
  expect(await read(chatId)).toEqual([404, ""]);
  expect(await read(NOBODYS)).toEqual([404, ""]);
  for (const id of [chatId, NOBODYS]) {
    await stranger.goto(`/pool/inbox/${id}`);
    await expect(stranger.getByText("Page not found").first()).toBeVisible();
    expect(await stranger.content()).not.toContain("Nova Lights");
  }
  await stranger.context().clearCookies();
  expect(await read(chatId)).toEqual([401, ""]);
  await stranger.goto(`/pool/inbox/${chatId}`);
  await expect(stranger).toHaveURL(/\/sign-in/);
  await stranger.close();
});

test("notifications are new once", async () => {
  // The suite runs no worker, which makes them every hour.
  await queryMail(
    `insert into pool_notification (user_id, kind, entry_id, workspace_id)
     select $1, 'liked_ends', id, workspace_id from pool_entry where workspace_id = $2`,
    [listenerId, workspaceId],
  );
  await queryMail(
    `insert into pool_notification (user_id, kind, entry_id, workspace_id, number)
     select member.user_id, news.kind::pool_news_kind, entry.id, entry.workspace_id, news.number
     from pool_entry entry
     join workspace_member member on member.workspace_id = entry.workspace_id
     cross join (values ('top_ten', null::int), ('listeners', 25)) as news (kind, number)
     where entry.workspace_id = $1`,
    [workspaceId],
  );
  // One of these, because nobody sees the Top 10 now, and the message that was
  // sent by keyboard. The Feed button of the artist's app says so on every page.
  await artist.goto("/contacts");
  const button = artist.getByRole("banner").getByRole("link", { name: "Feed" });
  await expect(button).toHaveAccessibleName(/Feed\s*2 new/);
  await fitsPhone(artist);
  await shot(artist, "pool-button");
  await artist.goto("/pool/inbox");
  await expect(inboxLink(artist)).toHaveAccessibleName(/2 new/);
  await artist.getByRole("link", { name: /^Notifications/ }).click();
  await expect(artist.getByText("25 people played Glass Harbour.")).toBeVisible();
  await expect(artist.getByText(/Top 10/)).toHaveCount(0);
  await expect(artist.getByRole("link", { name: /^Notifications/ })).toHaveText("Notifications");
  await expect(inboxLink(artist)).toHaveAccessibleName(/ 1 new/);
  await fitsPhone(artist);
  await shot(artist, "notifications-artist");
  await artist.reload();
  await expect(inboxLink(artist)).toHaveAccessibleName(/ 1 new/);

  await listener.goto("/pool/inbox?show=notifications");
  const news = listener.getByText("Glass Harbour leaves the pool within a day. You liked it.");
  await expect(news).toBeVisible();
  await shot(listener, "notifications-listener");
  await news.getByRole("link").click();
  await expect(listener).toHaveURL(/\/pool\?track=/);
  await expect(
    inFeed(listener, "Glass Harbour").getByRole("button", { name: "Play Glass Harbour" }),
  ).toBeVisible();
});

test("the daily email goes off in the inbox, and from the email without signing in", async ({
  browser,
}) => {
  await listener.goto("/pool/inbox");
  const email = listener.getByRole("region", { name: "Email about new messages" });
  await expect(email.getByText("The email is on.")).toBeVisible();
  await email.getByRole("button", { name: "Turn it off" }).click();
  await expect(email.getByText("The email is off.")).toBeVisible();
  await email.getByRole("button", { name: "Turn it on" }).click();
  await expect(email.getByText("The email is on.")).toBeVisible();

  const setting = async () => {
    const [row] = await queryMail<{ key: string; off: boolean }>(
      `select off_key as key, turned_off_at is not null as off
       from pool_inbox_email where user_id = $1`,
      [listenerId],
    );
    return row!;
  };
  const { key, off } = await setting();
  expect(off).toBe(false);
  const mail = await browser.newPage();
  await mail.setViewportSize(PHONE);
  await mail.goto(`/pool-email/${key}`);
  expect((await setting()).off).toBe(false);
  await fitsPhone(mail);
  await shot(mail, "email-off");
  await mail.getByRole("button", { name: "Turn it off" }).click();
  await expect(mail.getByRole("heading", { name: "The email is off" })).toBeFocused();
  expect((await setting()).off).toBe(true);
  // What a mail program presses, for this key and for one that is nobody's.
  for (const one of [key, "7f1d1c4e-2f43-4a59-9d0a-0f4b8a2d6c11"]) {
    const answer = await mail.request.post(`/pool-email/${one}/one-click`);
    expect([answer.status(), await answer.text()]).toEqual([200, ""]);
  }
  await mail.close();
});
