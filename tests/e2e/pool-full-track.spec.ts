import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { becomeListener, endFirstDay } from "./support/listener";
import { queryMail } from "./support/mail-database";
import { signInAsNewMember } from "./support/member";
import {
  expectOneAtATime,
  expectSound,
  inFeed,
  openFeed,
  putInFeed,
  soundOf,
  storePoolCopy,
  watchSound,
} from "./support/pool-feed";

// Runs against the second instance (playwright.config.ts), where the pool is
// open. What stands before a full track of the pool: the first day, the
// promise, and a limit that was reached meanwhile. Fictional people only.

const PHONE = { width: 390, height: 844 };
/** Set to a folder to keep pictures of the screens. */
const SHOTS = process.env.POOL_SCREENSHOTS;

let listener: Page;
let listenerId: string;
let workspaceId: string;
let entryId: string;

test.beforeAll(async ({ browser }) => {
  await queryMail("delete from pool_entry");
  const artist = await browser.newPage();
  ({ workspaceId } = await signInAsNewMember(artist, {
    ownWorkspace: true,
    secondInstance: true,
    emailVerified: true,
  }));
  await artist.close();
  ({ entryId } = await putInFeed(workspaceId, {
    title: "Night Drive",
    artist: "Avery Bloom",
    genres: ["techno"],
    seconds: 90,
    clipStart: 30,
    clipFile: true,
  }));
  await putInFeed(workspaceId, {
    title: "Glasshouse",
    artist: "Mira Sol",
    genres: ["techno"],
    seconds: 60,
    clipStart: 10,
    clipFile: true,
    hoursAgo: 2,
  });
  listener = await browser.newPage({ viewport: PHONE, hasTouch: true, isMobile: true });
  await watchSound(listener);
  listenerId = await becomeListener(listener, "Mara Voss");
});
test.afterAll(async () => {
  // Another spec begins with an empty pool.
  await queryMail("delete from pool_entry where workspace_id = $1", [workspaceId]);
  await listener.close();
});

async function shot(name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await listener.waitForTimeout(400);
  await listener.screenshot({ path: `${SHOTS}/${name}.png` });
}
/** Nothing sideways, and the window fits, on a small phone in both reading directions. */
async function fitsSmallPhone() {
  await listener.setViewportSize({ width: 320, height: 640 });
  for (const dir of ["rtl", "ltr"]) {
    await listener.evaluate((value) => (document.documentElement.dir = value), dir);
    const wider = await listener
      .getByRole("dialog")
      .evaluate((box) => box.scrollWidth - box.clientWidth);
    expect(wider, dir).toBeLessThanOrEqual(0);
    await expect(listener.getByRole("dialog")).toBeInViewport({ ratio: 1 });
  }
  await listener.setViewportSize(PHONE);
}
const track = () => inFeed(listener, "Night Drive");
const isShort = async () => (await soundOf(listener))?.clip;

test("on the first day the short plays, and the page says when full tracks open", async () => {
  await openFeed(listener);
  await track().getByRole("button", { name: "Play Night Drive" }).click();
  await expectSound(listener, entryId);
  await track().getByRole("button", { name: "Full track" }).click();
  const sheet = listener.getByRole("dialog", { name: "Full tracks open soon" });
  await expect(sheet.getByText(/^On your first day you hear the shorts\./)).toBeVisible();
  await expect(sheet.locator("time")).toHaveText(/\d{4}/);
  await shot("first-day");
  await fitsSmallPhone();
  await listener.keyboard.press("Escape");
  await expect(track().getByRole("button", { name: "Short" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expectSound(listener, entryId);
  expect(await isShort()).toBe(true);
});

test("the promise comes once, and then the full track goes on with their name on it", async () => {
  await endFirstDay(listenerId, { promised: false });
  await openFeed(listener);
  await track().getByRole("button", { name: "Play Night Drive" }).click();
  await expectSound(listener, entryId);
  await track().getByRole("button", { name: "Full track" }).click();
  const sheet = listener.getByRole("dialog", { name: "Before your first full track" });
  await expect(
    sheet.getByText("This music is unreleased. I will not record it or pass it on."),
  ).toBeVisible();
  await shot("promise");
  await fitsSmallPhone();
  // Closing it is no promise.
  await listener.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  expect(await isShort()).toBe(true);

  await track().getByRole("button", { name: "Full track" }).click();
  await sheet.getByRole("button", { name: "I promise" }).click();
  await expect(sheet).toHaveCount(0);
  await expect.poll(isShort).toBe(false);
  await expectSound(listener, entryId);
  await expect(track().getByText("Playing for Mara Voss")).toBeVisible();
  await expectOneAtATime(listener);
  await shot("name-on-the-player");
  const [row] = await queryMail<{ version: number; promised: boolean }>(
    `select promise_version as version, promised_at is not null as promised
     from listener_profile where user_id = $1`,
    [listenerId],
  );
  expect(row).toEqual({ version: 1, promised: true });

  await listener.reload();
  await expect(listener.getByRole("feed")).toBeFocused();
  await track().getByRole("button", { name: "Full track" }).click();
  await expect.poll(isShort).toBe(false);
  await expect(listener.getByRole("dialog")).toHaveCount(0);
});

test("a promise that is saved after a swipe does not change what plays", async () => {
  await endFirstDay(listenerId, { promised: false });
  await openFeed(listener);
  await track().getByRole("button", { name: "Play Night Drive" }).click();
  await expectSound(listener, entryId);
  let save = () => {};
  const swiped = new Promise<void>((resolve) => (save = resolve));
  await listener.route("**/pool?*", async (route) => {
    if (route.request().method() === "POST") await swiped;
    await route.fallback();
  });
  await track().getByRole("button", { name: "Full track" }).click();
  await listener.getByRole("button", { name: "I promise" }).click();
  await listener.keyboard.press("Escape");
  await listener.getByRole("feed").press("ArrowDown");
  const next = inFeed(listener, "Glasshouse");
  await expect(next.getByRole("button", { name: "Pause Glasshouse" })).toBeVisible();
  const saved = listener.waitForResponse((answer) => answer.request().method() === "POST");
  save();
  await saved;
  await listener.waitForTimeout(500);
  await expect(next.getByRole("button", { name: "Short" })).toHaveAttribute("aria-pressed", "true");
  expect(await isShort()).toBe(true);
  await listener.unroute("**/pool?*");
  // It counts all the same.
  await next.getByRole("button", { name: "Full track" }).click();
  await expect.poll(isShort).toBe(false);
  await expect(listener.getByRole("dialog")).toHaveCount(0);
});

test("a page that opened before the pool had its copy plays on, and a new page plays the copy", async () => {
  const files: string[] = [];
  listener.on("request", (request) => {
    const full = new URL(request.url()).searchParams.get("full");
    if (full !== null) files.push(full.replace(/^upload-.*/, "upload").replace(/^.{36}$/, "copy"));
  });
  /** On the page that is open: the short, and then the full track from the same moment. */
  const goOn = async () => {
    files.length = 0;
    await track().getByRole("button", { name: "Full track" }).click();
    await expect.poll(isShort).toBe(false);
    await expectSound(listener, entryId);
    const { at } = (await soundOf(listener))!;
    expect(at).toBeGreaterThanOrEqual(30);
    expect(at).toBeLessThan(45);
    await expect(track().getByText("This track did not load.")).toHaveCount(0);
    await expect(listener.getByRole("dialog")).toHaveCount(0);
    return [...new Set(files)];
  };
  const open = async () => {
    await openFeed(listener);
    await track().getByRole("button", { name: "Play Night Drive" }).click();
    await expectSound(listener, entryId);
    expect(await isShort()).toBe(true);
  };

  await open();
  await storePoolCopy(entryId, { seconds: 90 });
  expect(await goOn()).toEqual(["upload"]);
  await open();
  expect(await goOn()).toEqual(["copy"]);

  // Nothing is left of the copy, as after a new start of the worker: the page asks anew.
  await open();
  await queryMail("delete from pool_copy where entry_id = $1", [entryId]);
  expect(await goOn()).toEqual(["copy", "upload"]);

  // So does a page that was open for a long time.
  await open();
  await storePoolCopy(entryId, { seconds: 90, hoursAgo: 4 });
  expect(await goOn()).toEqual(["upload", "copy"]);
  await expectOneAtATime(listener);
});

test("a full track that is refused meanwhile says why, and the short goes on", async () => {
  await openFeed(listener);
  await track().getByRole("button", { name: "Play Night Drive" }).click();
  await expectSound(listener, entryId);
  await queryMail(`update "user" set created_at = now() where id = $1`, [listenerId]);
  await track().getByRole("button", { name: "Full track" }).click();
  await expect(listener.getByRole("dialog", { name: "Full tracks open soon" })).toBeVisible();
  await listener.keyboard.press("Escape");
  await expect(track().getByRole("button", { name: "Short" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(track().getByText("This track did not load.")).toHaveCount(0);
  await expectSound(listener, entryId);
  expect(await isShort()).toBe(true);
});
