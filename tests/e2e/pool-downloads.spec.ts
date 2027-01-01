import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { openDisclosure } from "./support/disclosure";
import { becomeListener, endFirstDay } from "./support/listener";
import { queryMail } from "./support/mail-database";
import { signInAsNewMember } from "./support/member";
import { inFeed, openFeed, putInFeed, watchSound } from "./support/pool-feed";

// Runs against the second instance (playwright.config.ts), where the pool is
// open and copies carry no mark. One track, from "nobody" to a download and
// back, in order (ADR-0008). Fictional people only.
test.describe.configure({ mode: "serial" });

const PHONE = { width: 390, height: 844 };
const TRACK = "Paper Lanterns";
/** Set to a folder to keep pictures of the screens. */
const SHOTS = process.env.POOL_SCREENSHOTS;

let artist: Page;
let listener: Page;
let artistId: string;
let workspaceId: string;
let listenerId: string;
let entryId: string;
let trackId: string;

test.beforeAll(async ({ browser }) => {
  await queryMail("delete from pool_entry");
  artist = await browser.newPage({ viewport: PHONE });
  ({ workspaceId, userId: artistId } = await signInAsNewMember(artist, {
    ownWorkspace: true,
    secondInstance: true,
    emailVerified: true,
  }));
  await queryMail("insert into artist_profile (workspace_id, display_name) values ($1, $2)", [
    workspaceId,
    "Avery Bloom",
  ]);
  // A track that was in before downloads were there.
  ({ entryId, trackId } = await putInFeed(workspaceId, { title: TRACK, artist: "Avery Bloom" }));
  listener = await browser.newPage({ viewport: PHONE, hasTouch: true, isMobile: true });
  await watchSound(listener);
  listenerId = await becomeListener(listener, "Mara Voss");
});
test.afterAll(async () => {
  // Another spec begins with an empty pool.
  await queryMail("delete from pool_entry where workspace_id = $1", [workspaceId]);
  await Promise.all([artist.close(), listener.close()]);
});

/** The page as it is, dark and light: with the person's own theme, loaded once more. */
async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const who = page === listener ? listenerId : artistId;
  for (const [look, theme] of [
    ["light", "daylight"],
    ["dark", "studio"],
  ]) {
    await queryMail('update "user" set app_theme = $2 where id = $1', [who, theme]);
    await page.evaluate(
      (stamp) =>
        new Promise((done) => {
          const sheet = document.querySelector<HTMLLinkElement>('link[href^="/theme.css"]')!;
          sheet.onload = done;
          sheet.href = `/theme.css?${stamp}`;
        }),
      look,
    );
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${SHOTS}/${name}-${look}.png` });
  }
}

/** Nothing sideways on a small phone, in both reading directions. */
async function fitsSmallPhone(page: Page, box: Locator) {
  await page.setViewportSize({ width: 320, height: 640 });
  for (const dir of ["rtl", "ltr"]) {
    await page.evaluate((value) => (document.documentElement.dir = value), dir);
    expect(await box.evaluate((it) => it.scrollWidth - it.clientWidth), dir).toBeLessThanOrEqual(0);
  }
  await page.setViewportSize(PHONE);
}

const track = () => inFeed(listener, TRACK);
const downloadButton = () => track().getByRole("button", { name: `Download ${TRACK}` });
const downloadSheet = () => listener.getByRole("dialog", { name: `Download ${TRACK}` });
async function openMore() {
  await track()
    .getByRole("button", { name: `More for ${TRACK}` })
    .click();
  // Its name changes with the place in it.
  await expect(listener.getByRole("dialog", { name: TRACK })).toBeVisible();
  return listener.getByRole("dialog");
}
async function choose(who: RegExp) {
  await artist.goto(`/tracks/${trackId}`);
  const row = await openDisclosure(artist, "Track pool");
  await row.getByRole("radio", { name: who }).check();
  await row.getByRole("button", { name: "Save downloads" }).click();
  await expect(row.getByText("Saved. It counts from now on.")).toBeVisible();
  await expect(row.getByRole("radio", { name: who })).toBeChecked();
  return row;
}

test("the artist is asked first, unless they choose something else", async () => {
  await openFeed(listener);
  await expect(downloadButton()).toHaveCount(0);
  await expect(
    (await openMore()).getByRole("button", { name: /^Ask for a download/ }),
  ).toBeVisible();

  await artist.goto(`/tracks/${trackId}`);
  const row = await openDisclosure(artist, "Track pool");
  await expect(row.getByRole("radio", { name: /^Ask me each time/ })).toBeChecked();
  await expect(row.getByRole("radio", { name: /The MP3 copy/ })).toBeChecked();
  await choose(/^Nobody/);
  // Nobody gets a file, so there is none to choose.
  await expect(row.getByRole("radio", { name: /The MP3 copy/ })).toBeHidden();
  await openFeed(listener);
  const more = await openMore();
  await expect(more.getByRole("button", { name: /^Report/ })).toBeVisible();
  await expect(more.getByText(/download/)).toHaveCount(0);

  await choose(/^Ask me each time/);
  // "Saved" never stands next to a choice that is not.
  await row.getByRole("radio", { name: /^Everybody/ }).check();
  await expect(row.getByText("Saved. It counts from now on.")).toHaveCount(0);
  await row.getByRole("radio", { name: /^Ask me each time/ }).check();
  // This server makes no marks, so nothing says that it does.
  await expect(row.getByText(/inaudible mark/)).toHaveCount(0);
  await fitsSmallPhone(artist, artist.locator("html"));
  await row.getByText("Who may download it").scrollIntoViewIfNeeded();
  await shot(artist, "artist-setting");
});

test("a listener asks with a few words, by keyboard alone", async () => {
  await openFeed(listener);
  await expect(downloadButton()).toHaveCount(0);
  const more = await openMore();
  const ask = more.getByRole("button", { name: /^Ask for a download/ });
  await fitsSmallPhone(listener, more);
  await shot(listener, "menu");
  await ask.focus();
  await listener.keyboard.press("Enter");
  const words = more.getByLabel("A few words (optional)");
  await expect(words).toBeFocused();
  await expect(more.getByText(/The artist sees your name \(Mara Voss\)/)).toBeVisible();
  await listener.keyboard.type("For my set on Friday.");
  await fitsSmallPhone(listener, more);
  await shot(listener, "ask");
  await listener.keyboard.press("Tab");
  await expect(more.getByRole("button", { name: "Send the question" })).toBeFocused();
  await listener.keyboard.press("Enter");
  const asked = more.getByText(/^You asked for a download\./);
  await expect(asked).toBeFocused();
  await expect(ask).toHaveCount(0);
  await more.getByRole("button", { name: "Back" }).press("Enter");
  await expect(more.getByText("You asked for a download", { exact: true })).toBeVisible();
  // The row it came from is gone, so the first one that can be pressed.
  await expect(more.getByRole("button", { name: /^Keep/ })).toBeFocused();
  await shot(listener, "asked");

  await openFeed(listener);
  await expect(
    (await openMore()).getByText("You asked for a download", { exact: true }),
  ).toBeVisible();
  await listener.keyboard.press("Escape");
});

test("the artist says not now, which nobody hears, and later yes", async () => {
  await artist.goto("/pool/inbox");
  await artist.getByRole("link", { name: /Mara Voss/ }).click();
  await expect(artist.getByText("For my set on Friday.")).toBeVisible();
  await expect(artist.getByText(`Asks for a download of ${TRACK}`)).toBeVisible();
  await fitsSmallPhone(artist, artist.locator("html"));
  await shot(artist, "question");
  await artist.getByRole("button", { name: `Not now: the download of ${TRACK}` }).click();
  await expect(artist.getByText(/^You said not now\. They are not told\./)).toBeVisible();

  await listener.goto("/pool/inbox");
  await expect(listener.getByText(/not now/i)).toHaveCount(0);
  await expect(listener.getByText("You asked for a download: For my set on Friday.")).toBeVisible();
  await listener.getByRole("link", { name: /Avery Bloom/ }).click();
  await expect(listener.getByText("Waits for the artist's answer.")).toBeVisible();
  await expect(listener.getByRole("button", { name: /^Allow/ })).toHaveCount(0);

  await artist.getByRole("button", { name: `Allow the download of ${TRACK}` }).click();
  await expect(artist.getByText(/^You said yes\./)).toBeVisible();
  await shot(artist, "allowed");
  await listener.goto("/pool/inbox?show=notifications");
  await expect(listener.getByText(TRACK).first()).toBeVisible();
  await shot(listener, "notification");
});

test("the download waits for the first day and the promise, and then the file comes", async () => {
  await openFeed(listener);
  await downloadButton().click();
  await expect(
    downloadSheet().getByText(/^On your first day you cannot download yet/),
  ).toBeVisible();
  await expect(downloadSheet().getByRole("button", { name: "Download" })).toHaveCount(0);

  await endFirstDay(listenerId, { promised: false });
  await openFeed(listener);
  await shot(listener, "button");
  await downloadButton().click();
  const sheet = downloadSheet();
  await expect(sheet.getByText("I will not record it or pass it on.")).toBeVisible();
  await sheet.getByRole("button", { name: "I promise" }).click();
  await expect(sheet.getByText(/your name \(Mara Voss\), your role, and when/)).toBeVisible();
  await expect(sheet.getByText(/inaudible mark/)).toHaveCount(0);
  await fitsSmallPhone(listener, sheet);
  await shot(listener, "download");
  expect(await downloads()).toBe(0);

  const file = listener.waitForEvent("download");
  await sheet.getByRole("button", { name: "Download", exact: true }).click();
  const got = await file;
  expect(got.suggestedFilename()).toMatch(/\.mp3$/);
  expect((await readFile(await got.path())).length).toBeGreaterThan(1000);
  await expect(sheet.getByText("Starting the download.")).toBeFocused();
  await expect(sheet.getByRole("link", { name: "Get the file" })).toBeVisible();
  await shot(listener, "started");
  expect(await downloads()).toBe(1);

  await artist.goto(`/tracks/${trackId}`);
  const row = await openDisclosure(artist, "Track pool");
  await expect(row.getByRole("heading", { name: "Who asked for a download" })).toBeVisible();
  await expect(row.getByText(/You said yes/)).toBeVisible();
  await row.getByRole("heading", { name: "Who downloaded it" }).scrollIntoViewIfNeeded();
  await expect(row.getByText(/Once, last/)).toBeVisible();
  await shot(artist, "artist-lists");
});

test("a copy that fails and the end of the day's number are said in the window", async () => {
  await openFeed(listener);
  await downloadButton().click();
  const sheet = downloadSheet();
  const start = sheet.getByRole("button", { name: "Download", exact: true });
  await listener.route("**/download", (route) => route.fulfill({ status: 503 }), { times: 1 });
  await start.click();
  await expect(sheet.getByText(/^Your copy could not be made just now/)).toBeVisible();

  await queryMail(
    `insert into pool_download (entry_id, workspace_id, user_id)
     select $1, $2, $3 from generate_series(1, 19)`,
    [entryId, workspaceId, listenerId],
  );
  await start.click();
  await expect(sheet.getByText(/^That was the most you can download in one day/)).toBeFocused();
  await expect(start).toHaveCount(0);
  expect(await downloads()).toBe(20);
  await shot(listener, "used-up");
  await queryMail("delete from pool_download where user_id = $1", [listenerId]);
});

test("a copy that fails behind a closed window is still told, and starts only once", async () => {
  await openFeed(listener);
  await downloadButton().click();
  const sheet = downloadSheet();
  let requests = 0;
  let fail = () => {};
  const wait = new Promise<void>((resolve) => (fail = resolve));
  await listener.route("**/download", async (route) => {
    requests += 1;
    await wait;
    await route.fulfill({ status: 503 });
  });
  await sheet.getByRole("button", { name: "Download", exact: true }).click();
  await expect(sheet.getByText(/^Making your own copy/)).toBeVisible();
  await listener.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  // Opened again it still says so, and does not begin a second one.
  await downloadButton().click();
  await expect(sheet.getByText(/^Making your own copy/)).toBeVisible();
  await listener.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  fail();
  const lost = listener.getByText(`The download of ${TRACK} did not come.`);
  await expect(lost).toBeVisible();
  await shot(listener, "lost");
  await listener.getByRole("button", { name: "Why" }).click();
  await expect(sheet.getByText(/^Your copy could not be made just now/)).toBeVisible();
  expect(requests).toBe(1);
  await listener.keyboard.press("Escape");
  await expect(lost).toHaveCount(0);
  await listener.unroute("**/download");
});

test("the bar says how far the copy is, in the window and behind it", async () => {
  // This instance has no marking programs, so the answers of one that has stand in.
  let progress: object | null = null;
  await listener.route("**/download/progress", (route) => route.fulfill({ json: progress }));
  let finish = () => {};
  const wait = new Promise<void>((resolve) => (finish = resolve));
  await listener.route("**/download", async (route) => {
    await wait;
    await route.continue();
  });
  await openFeed(listener);
  await downloadButton().click();
  const sheet = downloadSheet();
  await sheet.getByRole("button", { name: "Download", exact: true }).click();
  await expect(sheet.getByText(/You can go on listening/)).toBeVisible();
  const bar = sheet.getByRole("progressbar", { name: "Your own copy" });
  // Nothing is made up before the server says something.
  await expect(bar).not.toHaveAttribute("aria-valuenow");
  await shot(listener, "copy-begins");
  progress = { ahead: 2, percent: 0, secondsLeft: 95 };
  await expect(
    sheet.getByText("2 copies for other people are made first. About 2 minutes left"),
  ).toBeVisible();
  await fitsSmallPhone(listener, sheet);
  await shot(listener, "copy-waits");
  progress = { ahead: 0, percent: 41, secondsLeft: 23 };
  await expect(bar).toHaveAttribute("aria-valuenow", "41");
  await expect(sheet.getByText("About 25 seconds left", { exact: true })).toBeVisible();
  await shot(listener, "copy-in-window");
  // Somebody who closes the page would get no file.
  const asks = () =>
    listener.evaluate(() => {
      const leaving = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(leaving);
      return leaving.defaultPrevented;
    });
  expect(await asks()).toBe(true);

  await listener.keyboard.press("Escape");
  const line = listener.getByRole("button", { name: `Making your copy of ${TRACK}` });
  await expect(line).toContainText("About 25 seconds left");
  await shot(listener, "copy-behind");
  // A look at another page of the pool takes nothing away.
  await listener
    .getByRole("navigation", { name: "Pool", exact: true })
    .getByRole("link", { name: /^Inbox/ })
    .click();
  await expect(listener).toHaveURL(/\/pool\/inbox/);
  expect(await asks()).toBe(true);
  await listener.goBack();
  await expect(line).toContainText("About 25 seconds left");
  await listener.setViewportSize({ width: 320, height: 640 });
  const box = (await line.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(320);
  await listener.setViewportSize(PHONE);
  progress = { ahead: 0, percent: 88, secondsLeft: 4 };
  await expect(line).toContainText("A few seconds left");
  await line.click();
  await expect(bar).toHaveAttribute("aria-valuenow", "88");
  await listener.keyboard.press("Escape");

  const file = listener.waitForEvent("download");
  finish();
  await file;
  await expect(line).toHaveCount(0);
  expect(await asks()).toBe(false);
  await listener.unroute("**/download");
  await listener.unroute("**/download/progress");
});

test("a copy that is ready behind a closed window says so, and the window begins anew", async () => {
  await openFeed(listener);
  const sheet = downloadSheet();
  const start = sheet.getByRole("button", { name: "Download", exact: true });
  const came = listener.getByText(`The download of ${TRACK} has started.`);
  for (const then of ["open the window again", "wait"]) {
    let finish = () => {};
    const wait = new Promise<void>((resolve) => (finish = resolve));
    await listener.route("**/download", async (route) => {
      await wait;
      await route.continue();
    });
    await downloadButton().click();
    await expect(start).toBeVisible();
    await start.click();
    await expect(sheet.getByText(/^Making your own copy/)).toBeVisible();
    await listener.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect(came).toHaveCount(0);
    const file = listener.waitForEvent("download");
    finish();
    await file;
    await expect(came).toBeVisible();
    await shot(listener, "came");
    if (then === "wait") await expect(came).toHaveCount(0, { timeout: 12_000 });
    else {
      await downloadButton().click();
      await expect(start).toBeVisible();
      await expect(sheet.getByText("Starting the download.")).toHaveCount(0);
      await listener.keyboard.press("Escape");
      await expect(came).toHaveCount(0);
    }
    await listener.unroute("**/download");
  }
});

test("nobody means nobody from that moment, also for an address that was given out", async () => {
  await openFeed(listener);
  await downloadButton().click();
  const sheet = downloadSheet();
  const file = listener.waitForEvent("download");
  await sheet.getByRole("button", { name: "Download", exact: true }).click();
  await file;
  const address = await sheet.getByRole("link", { name: "Get the file" }).getAttribute("href");
  expect((await listener.request.get(address!)).status()).toBe(200);
  // It is theirs alone.
  expect((await artist.request.get(address!)).status()).toBe(404);

  await openFeed(listener);
  await downloadButton().click();
  await choose(/^Nobody/);
  expect((await listener.request.get(address!)).status()).toBe(404);
  await sheet.getByRole("button", { name: "Download", exact: true }).click();
  await expect(sheet.getByText("You cannot download this track any more.")).toBeFocused();
  // The same answer as for a track that never was.
  const nothing = await listener.request.get(`/pool/tracks/${randomUUID()}/download`);
  expect(nothing.status()).toBe(404);
  await openFeed(listener);
  await expect(downloadButton()).toHaveCount(0);
});

async function downloads(): Promise<number> {
  const [row] = await queryMail<{ count: number }>(
    "select count(*)::int as count from pool_download where user_id = $1",
    [listenerId],
  );
  return row!.count;
}
