import { mkdirSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { deleteMessages, waitForMessage } from "../support/mailpit";
import { E2E_MAIL_BASE_URL } from "./config";
import { becomeListener, endFirstDay } from "./support/listener";
import { queryMail } from "./support/mail-database";
import { signInAsNewMember } from "./support/member";
import {
  addListeners,
  expectOneAtATime,
  expectSilence,
  expectSound,
  fullTrackAddress,
  inFeed,
  NEWEST,
  openFeed,
  putInFeed,
  soundOf,
  swipe,
  watchSound,
} from "./support/pool-feed";

// Runs against the second instance (playwright.config.ts), where the pool is
// open. The feed that listeners swipe through (ADR-0008). The tracks are
// written to the database: track-pool.spec.ts puts one in as an artist does.
// Fictional people only.

const PHONE = { width: 390, height: 844 };
const SMALL_PHONE = { width: 320, height: 640 };
const COMPUTER = { width: 1280, height: 900 };
/** Set to a folder to keep pictures of the screens. */
const SHOTS = process.env.POOL_SCREENSHOTS;
/** A jump may take a moment, and the sound goes on meanwhile. */
const ABOUT = 1.5;

/** One listener, with a phone and a computer. */
let phone: Page;
let computer: Page;
let artist: Page;
let workspaceId: string;
let listenerId: string;
let nightDrive: string;
let glasshouse: string;
let lowTide: string;

/** The pictures of the tracks: no test asks another host for one. */
const COVERS = [
  `<rect width="600" height="600" fill="#24124a"/><circle cx="300" cy="270" r="140" fill="#ffb14d"/>
   <path d="M0 400h600v200H0z" fill="#170a30"/><path d="M280 400h40l60 200H220z" fill="#ffd45e"/>`,
  `<rect width="600" height="600" fill="#f4b8c4"/><path d="M90 600V300a210 210 0 0 1 420 0v300z" fill="#0c4a4a"/>
   <circle cx="390" cy="200" r="60" fill="#ffdf94"/><path d="M300 250q90 170 0 350q-90-180 0-350" fill="#4fd39a"/>`,
];

async function openPage(page: Page) {
  await watchSound(page);
  await page.route("**/pool/tracks/*/artwork", (route) => {
    const cover = COVERS[route.request().url().includes(nightDrive) ? 0 : 1];
    return route.fulfill({
      contentType: "image/svg+xml",
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600">${cover}</svg>`,
    });
  });
}

test.beforeAll(async ({ browser }) => {
  await queryMail("delete from pool_entry");
  artist = await browser.newPage({ viewport: COMPUTER });
  ({ workspaceId } = await signInAsNewMember(artist, {
    ownWorkspace: true,
    secondInstance: true,
    emailVerified: true,
  }));
  await queryMail("insert into artist_profile (workspace_id, display_name) values ($1, $2)", [
    workspaceId,
    "Nova Lights",
  ]);
  ({ entryId: nightDrive } = await putInFeed(workspaceId, {
    title: "Night Drive",
    version: "Extended mix",
    artist: "Avery Bloom",
    bpm: 124,
    musicalKey: "A minor",
    genres: ["melodic_techno", "techno"],
    seconds: 90,
    clipStart: 30,
    clipFile: true,
    artwork: true,
  }));
  ({ entryId: glasshouse } = await putInFeed(workspaceId, {
    title: "Glasshouse",
    artist: "Mira Sol",
    bpm: 121,
    musicalKey: "C minor",
    genres: ["deep_house"],
    seconds: 60,
    clipStart: 10,
    hoursAgo: 2,
    artwork: true,
  }));
  ({ entryId: lowTide } = await putInFeed(workspaceId, {
    title: "Low Tide",
    genres: ["techno"],
    seconds: 8,
    hoursAgo: 3,
    daysLeft: 1,
  }));
  await addListeners(
    nightDrive,
    { dj: 4, producer: 3, label: 1 },
    { likes: 5, wouldPlay: 3, wentOn: 4, heardMost: 2 },
  );
  // Fewer than 5 people: the feed gives no number.
  await addListeners(glasshouse, { dj: 3 }, { likes: 3 });

  computer = await browser.newPage({ viewport: COMPUTER });
  await openPage(computer);
  listenerId = await becomeListener(computer, "Mara Voss");
  await endFirstDay(listenerId, { promised: true });
  // Heard before, all of them, so that the newest always comes first here. The numbers leave this out.
  await queryMail(
    `insert into pool_listen (entry_id, workspace_id, user_id, day, played, counted)
     select id, workspace_id, $1, current_date - 1, true, true from pool_entry`,
    [listenerId],
  );
  phone = await browser.newPage({
    viewport: PHONE,
    hasTouch: true,
    isMobile: true,
    storageState: await computer.context().storageState(),
  });
  await openPage(phone);
});
/** Each test begins with the same three tracks, which the listener left alone. */
test.beforeEach(async () => {
  await Promise.all([phone.goto("about:blank"), computer.goto("about:blank")]);
  await queryMail("delete from pool_reaction where user_id = $1", [listenerId]);
  await queryMail("delete from pool_hidden where user_id = $1", [listenerId]);
  await queryMail(
    "update pool_entry set closed_at = null, ends_at = now() + interval '1 day' where id = $1",
    [lowTide],
  );
  await phone.setViewportSize(PHONE);
  await computer.setViewportSize(COMPUTER);
});
test.afterAll(async () => {
  // Another spec begins with an empty pool.
  await queryMail("delete from pool_entry where workspace_id = $1", [workspaceId]);
  await queryMail(`delete from "user" where email like 'jo-%@example.com'`);
  await Promise.all([artist.close(), computer.close(), phone.close()]);
});

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  // What fades in is there.
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

const titleOnScreen = (page: Page) =>
  page.locator('[role="feed"] > article:not([inert]) h2').innerText();

/**
 * This track, or the end of the feed, fills the screen. Its title is there
 * before that, while the feed still slides, and a swipe would then begin
 * half-way.
 */
async function expectOnScreen(page: Page, heading: string | RegExp) {
  const title = page.getByRole("heading", { name: heading });
  const slide = page.locator('[role="feed"] > article:not([inert])').filter({ has: title });
  await expect(slide).toBeInViewport({ ratio: 0.99 });
  await expect(slide.getByRole("heading", { name: heading })).toBeInViewport({ ratio: 1 });
}

/** Seconds of the short or the track, as the waveform tells them. */
const position = async (track: Locator) =>
  Number(await track.getByRole("slider").getAttribute("aria-valuenow"));

/** What does not fit the screen, is cut off, or lies under something else. Empty when all is well. */
const misfits = (page: Page) =>
  page.evaluate(() => {
    const found: string[] = [];
    const [width, height] = [document.documentElement.clientWidth, window.innerHeight];
    const wider = document.documentElement.scrollWidth - width;
    if (wider > 0) found.push(`the page is ${wider} px too wide`);
    /** Drawn for people, and not only there for a screen reader. */
    const isSeen = (part: HTMLElement) => {
      for (let box: HTMLElement | null = part; box; box = box.parentElement) {
        if (getComputedStyle(box).display !== "contents" && box.offsetWidth <= 1) return false;
      }
      return part.checkVisibility() && !part.closest("[inert], [role=status]");
    };
    const feed = document.querySelector('[role="feed"]')!.closest("section")!;
    const parts = [...document.querySelectorAll("header, [data-tab-bar], aside"), feed]
      .flatMap((root) => [
        ...root.querySelectorAll<HTMLElement>("a, button, p, h2, li, [role=slider]"),
      ])
      .filter(isSeen);
    const name = (part: Element) =>
      `${part.tagName} "${part.getAttribute("aria-label") ?? part.textContent}"`;
    const pressed = parts.filter((part) => part.matches("a, button, [role=slider]"));
    for (const part of parts) {
      const box = part.getBoundingClientRect();
      if (
        box.left < -0.5 ||
        box.right > width + 0.5 ||
        box.top < -0.5 ||
        box.bottom > height + 0.5
      ) {
        found.push(`${name(part)} leaves the screen`);
      }
      const ends = getComputedStyle(part).textOverflow === "ellipsis";
      if (!ends && part.scrollWidth > part.clientWidth + 1 && part.clientWidth > 0) {
        found.push(`${name(part)} is cut off`);
      }
    }
    for (const part of pressed) {
      const box = part.getBoundingClientRect();
      const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      if (!top || !(part.contains(top) || top.contains(part))) {
        found.push(`${name(part)} lies under ${top ? name(top) : "nothing"}`);
      }
      for (const other of parts) {
        if (other === part || part.contains(other) || other.contains(part)) continue;
        const next = other.getBoundingClientRect();
        const across = Math.min(box.right, next.right) - Math.max(box.left, next.left);
        const down = Math.min(box.bottom, next.bottom) - Math.max(box.top, next.top);
        if (across > 1 && down > 2) found.push(`${name(part)} and ${name(other)} overlap`);
      }
    }
    return found;
  });

/** In both reading directions. */
async function expectToFit(page: Page, size: { width: number; height: number }) {
  await page.setViewportSize(size);
  for (const dir of ["ltr", "rtl"]) {
    await page.evaluate((value) => (document.documentElement.dir = value), dir);
    await expect.poll(() => misfits(page), `${size.width}x${size.height} ${dir}`).toEqual([]);
  }
  await page.evaluate(() => (document.documentElement.dir = "ltr"));
}

test("the first press plays, and a swipe brings the next track or the one before", async () => {
  await openFeed(phone);
  await expectOnScreen(phone, "Night Drive Extended mix");
  const first = inFeed(phone, "Night Drive");
  await expect(first.getByText("Avery Bloom")).toBeVisible();
  await expect(first.getByText("124 BPM")).toBeVisible();
  await expect(first.getByText("8 listeners", { exact: true })).toBeVisible();
  // A swipe before the first press makes no sound.
  await expectSilence(phone);
  await swipe(phone);
  await expectOnScreen(phone, "Glasshouse");
  await expectSilence(phone);
  await swipe(phone, -0.6);
  await expectOnScreen(phone, "Night Drive Extended mix");
  await phone.reload();
  await expect(phone.getByRole("feed")).toBeFocused();
  await expectOnScreen(phone, "Night Drive Extended mix");
  await shot(phone, "first-phone");
  // The title stands right under the cover, also on a tall phone.
  const coverBox = (await first.locator("[class*=cover]").first().boundingBox())!;
  const titleBox = (await first.getByRole("heading").boundingBox())!;
  const gap = titleBox.y - (coverBox.y + coverBox.height);
  expect(gap).toBeGreaterThan(0);
  expect(gap).toBeLessThan(24);

  await first.getByText("Tap to listen").click();
  await expectSound(phone, nightDrive);
  // The small file, from its start.
  expect(await soundOf(phone)).toMatchObject({ clip: true });
  await expect(first.getByRole("slider")).toHaveAttribute("aria-valuemax", "45");
  await expect(first.getByText("Tap to listen")).toHaveCount(0);
  await expect(phone.getByText("Swipe up for more")).toBeInViewport();
  await phone.waitForTimeout(3200);
  await shot(phone, "plays-phone");

  // A press on the cover pauses, and the next one goes on from there.
  const cover = first.locator("[class*=cover]").first();
  await cover.click();
  await expectSilence(phone);
  const paused = await position(first);
  await cover.click();
  await expectSound(phone, nightDrive);
  expect(await position(first)).toBeGreaterThanOrEqual(paused);

  // From here on, every track that stands still plays by itself.
  const left = (await soundOf(phone))!.at;
  await swipe(phone);
  await expectOnScreen(phone, "Glasshouse");
  await expectSound(phone, glasshouse);
  // Without a file of its own, the server cuts its short out of the track.
  expect((await soundOf(phone))!.clip).toBe(true);
  await expect(phone.getByText("Swipe up for more")).toHaveCount(0);
  await shot(phone, "second-phone");
  await swipe(phone);
  await expectOnScreen(phone, "Low Tide");
  await expectSound(phone, lowTide);
  await shot(phone, "no-cover-phone");
  await swipe(phone, -0.6);
  await expectOnScreen(phone, "Glasshouse");
  await swipe(phone, -0.6);
  await expectOnScreen(phone, "Night Drive Extended mix");
  await expectSound(phone, nightDrive);
  // It goes on where it was left.
  expect((await soundOf(phone))!.at).toBeGreaterThanOrEqual(left);
  await expectOneAtATime(phone);
});

test("the keyboard, the wheel and the buttons move the feed as well", async () => {
  await openFeed(computer);
  await expectOnScreen(computer, "Night Drive Extended mix");
  await expect(inFeed(computer, "Night Drive").getByText("Click to listen")).toBeVisible();
  await expect(inFeed(computer, "Night Drive").getByText("Tap to listen")).toBeHidden();
  await computer.keyboard.press("Space");
  await expectSound(computer, nightDrive);
  await computer.keyboard.press("ArrowDown");
  await expectOnScreen(computer, "Glasshouse");
  await expectSound(computer, glasshouse);
  await computer.keyboard.press("PageDown");
  await expectOnScreen(computer, "Low Tide");
  await computer.keyboard.press("ArrowUp");
  await expectOnScreen(computer, "Glasshouse");
  await computer.keyboard.press("Home");
  await expectOnScreen(computer, "Night Drive Extended mix");
  await expect(computer.getByRole("button", { name: "Previous track" })).toBeDisabled();
  await expectSound(computer, nightDrive);

  await computer.mouse.move(400, 450);
  await computer.mouse.wheel(0, 700);
  await expectOnScreen(computer, "Glasshouse");
  await expectSound(computer, glasshouse);

  await computer.getByRole("button", { name: "Next track" }).click();
  await expectOnScreen(computer, "Low Tide");
  await computer.getByRole("button", { name: "Previous track" }).click();
  await expectOnScreen(computer, "Glasshouse");
  await expectSound(computer, glasshouse);

  // The arrows go on with the feed after a press on something in the track.
  const like = inFeed(computer, "Glasshouse").getByRole("button", { name: /Like$/ });
  await like.focus();
  await computer.keyboard.press("ArrowDown");
  await expectOnScreen(computer, "Low Tide");
  await computer.keyboard.press("ArrowUp");
  await expectOnScreen(computer, "Glasshouse");
  await expectSound(computer, glasshouse);
  await computer.keyboard.press("Space");
  await expectSilence(computer);
  await expectOneAtATime(computer);
});

test("each quick press of an arrow moves one track, and a held one does not run away", async () => {
  /** Presses this far apart, in the page itself: a test's own way there takes longer. */
  const press = (key: string, apart: number, repeat = false) =>
    computer.evaluate(
      async (how) => {
        const feed = document.querySelector('[role="feed"]')!;
        const options = { key: how.key, bubbles: true, cancelable: true, repeat: how.repeat };
        feed.dispatchEvent(new KeyboardEvent("keydown", options));
        if (how.apart > 0) await new Promise((done) => setTimeout(done, how.apart));
        feed.dispatchEvent(new KeyboardEvent("keydown", options));
      },
      { key, apart, repeat },
    );
  await openFeed(computer);
  for (const apart of [0, 40, 80]) {
    await expectOnScreen(computer, "Night Drive Extended mix");
    await press("ArrowDown", apart);
    await expectOnScreen(computer, "Low Tide");
    await computer.waitForTimeout(400);
    await press("ArrowUp", apart);
    await expectOnScreen(computer, "Night Drive Extended mix");
    await computer.waitForTimeout(400);
  }
  await press("ArrowDown", 0, true);
  await expectOnScreen(computer, "Glasshouse");
  await computer.waitForTimeout(400);
  await expectOnScreen(computer, "Glasshouse");
});

test("a window that changes its size does not take back a press", async () => {
  await openFeed(computer);
  await expectOnScreen(computer, "Night Drive Extended mix");
  // At once, so that the page hears of the size after the press.
  await computer.evaluate(() => {
    const feed = document.querySelector<HTMLElement>('[role="feed"]')!;
    feed.style.bottom = "60px";
    feed.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  });
  await expectOnScreen(computer, "Glasshouse");
  await computer.waitForTimeout(400);
  await expectOnScreen(computer, "Glasshouse");
});

test("the next short waits until the first one is heard", async () => {
  const asked: string[] = [];
  let send = () => {};
  const held = new Promise<void>((resolve) => (send = resolve));
  await phone.route("**/pool/tracks/*/audio?*", async (route) => {
    const entryId = route.request().url().includes(nightDrive) ? "first" : "next";
    asked.push(entryId);
    if (entryId === "first") await held;
    await route.continue();
  });
  await openFeed(phone);
  await inFeed(phone, "Night Drive").getByRole("button", { name: "Play Night Drive" }).click();
  await expect.poll(() => asked).toContain("first");
  await phone.waitForTimeout(500);
  expect(asked).not.toContain("next");
  send();
  await expectSound(phone, nightDrive);
  // And then it is ready before somebody swipes.
  await expect.poll(() => asked).toContain("next");
  await phone.unroute("**/pool/tracks/*/audio?*");
});

test("a track that was paused stays silent after a look at the inbox", async () => {
  await openFeed(phone);
  const track = inFeed(phone, "Night Drive");
  await track.getByRole("button", { name: "Play Night Drive" }).click();
  await expectSound(phone, nightDrive);
  const inbox = phone.getByRole("link", { name: /^Inbox/ });
  const look = async () => {
    await inbox.click();
    await expect(phone.getByRole("heading", { name: "Inbox" })).toBeVisible();
    await expectSilence(phone);
    await phone.goBack();
    await expectOnScreen(phone, "Night Drive Extended mix");
  };
  // One that plays goes on, and a paused one waits for a press.
  await look();
  await expectSound(phone, nightDrive);
  await track.getByRole("button", { name: "Pause Night Drive" }).click();
  await expectSilence(phone);
  await look();
  await phone.waitForTimeout(700);
  await expectSilence(phone);
  await expect(track.getByRole("button", { name: "Play Night Drive" })).toBeVisible();
  await swipe(phone);
  await expectOnScreen(phone, "Glasshouse");
  await expectSound(phone, glasshouse);
});

test("the sound comes back with the connection, unless somebody paused", async () => {
  await openFeed(computer);
  await computer.keyboard.press("Space");
  await expectSound(computer, nightDrive);
  const swipeAway = async () => {
    await computer.context().setOffline(true);
    for (const title of ["Glasshouse", "Low Tide"]) {
      await computer.keyboard.press("ArrowDown");
      await expectOnScreen(computer, title);
      await computer.waitForTimeout(300);
    }
    await expect(
      inFeed(computer, "Low Tide").getByText("This track did not load. Press Play to try again."),
    ).toBeVisible();
    await expectSilence(computer);
  };
  await swipeAway();
  await computer.context().setOffline(false);
  await expectSound(computer, lowTide);
  await expect(inFeed(computer, "Low Tide").getByText("This track did not load.")).toHaveCount(0);

  // Somebody who never pressed Play hears nothing.
  await openFeed(computer);
  await swipeAway();
  await computer.context().setOffline(false);
  await computer.waitForTimeout(700);
  await expectSilence(computer);
});

test("the short begins again at its end, with a file of its own and without", async () => {
  for (const [title, entryId] of [
    ["Night Drive", nightDrive],
    ["Glasshouse", glasshouse],
    ["Low Tide", lowTide],
  ] as const) {
    await openFeed(phone, `${NEWEST}&track=${entryId}`);
    const track = inFeed(phone, title);
    await track.getByRole("button", { name: `Play ${title}` }).click();
    await expectSound(phone, entryId);
    await track.getByRole("slider").press("End");
    await expect.poll(async () => (await soundOf(phone))?.at ?? Infinity, title).toBeLessThan(3);
    await expectSound(phone, entryId);
    await expectOnScreen(phone, new RegExp(`^${title}`));
    await expect(track.getByRole("button", { name: "Short" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    if (title === "Night Drive") await shot(phone, "heard-once-phone");
  }
});

test("Full track goes on from the same moment, and to the next track at its end", async () => {
  for (const [title, entryId, begin] of [
    ["Night Drive", nightDrive, 30],
    ["Glasshouse", glasshouse, 10],
  ] as const) {
    await openFeed(phone, `${NEWEST}&track=${entryId}`);
    const track = inFeed(phone, title);
    await track.getByRole("button", { name: `Play ${title}` }).click();
    await expect.poll(() => position(track), title).toBeGreaterThanOrEqual(2);
    const before = begin + (await position(track));
    await track.getByRole("button", { name: "Full track" }).click();
    await expect.poll(async () => (await soundOf(phone))?.clip, title).toBe(false);
    const after = (await soundOf(phone))!;
    expect(after.entryId).toBe(entryId);
    expect(after.at, title).toBeGreaterThanOrEqual(before - 0.5);
    expect(after.at, title).toBeLessThan(before + 1 + ABOUT);
    await expect(track.getByRole("slider")).toHaveAttribute(
      "aria-valuemax",
      title === "Night Drive" ? "90" : "60",
    );
    if (title === "Night Drive") {
      await phone.waitForTimeout(500);
      await shot(phone, "full-track-phone");
    }
    await track.getByRole("button", { name: "Play from the start" }).click();
    await expect.poll(async () => (await soundOf(phone))?.at ?? Infinity).toBeLessThan(ABOUT);
    await track.getByRole("button", { name: "Short" }).click();
    await expect(track.getByRole("slider")).toHaveAttribute("aria-valuemax", "45");
    await expect.poll(() => position(track)).toBeLessThanOrEqual(1);
    await expectSound(phone, entryId);
    await expectOneAtATime(phone);
  }

  // Asked for once, it plays to its end, and then the next one starts with its short.
  const track = inFeed(phone, "Glasshouse");
  await track.getByRole("button", { name: "Full track" }).click();
  await expect(track.getByRole("slider")).toHaveAttribute("aria-valuemax", "60");
  await track.getByRole("slider").press("End");
  await expect(inFeed(phone, "Glasshouse")).toHaveCount(0);
  await expectOnScreen(phone, "Night Drive Extended mix");
  await expectSound(phone, nightDrive);
  expect((await soundOf(phone))!.clip).toBe(true);
  await expectOneAtATime(phone);
});

test("on a locked phone, the next track comes by itself and from the lock screen", async () => {
  await phone.addInitScript(() => {
    const handlers: Record<string, ((details: object) => void) | null> = {};
    Object.assign(window, { lockScreenHandlers: handlers });
    navigator.mediaSession.setActionHandler = (action, handler) => {
      handlers[action] = handler as ((details: object) => void) | null;
    };
    // What a browser does with a page that nobody sees: it is hidden, and tells of no scrolling.
    addEventListener("lock-the-phone", () => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      addEventListener("scroll", (event) => event.stopImmediatePropagation(), true);
    });
  });
  const press = (action: string) =>
    phone.evaluate((name) => {
      const { lockScreenHandlers } = window as unknown as {
        lockScreenHandlers: Record<string, ((details: object) => void) | null>;
      };
      lockScreenHandlers[name]?.({ action: name });
    }, action);

  await openFeed(phone, `${NEWEST}&track=${glasshouse}`);
  const track = inFeed(phone, "Glasshouse");
  await track.getByRole("button", { name: "Play Glasshouse" }).click();
  await track.getByRole("button", { name: "Full track" }).click();
  await expect(track.getByRole("slider")).toHaveAttribute("aria-valuemax", "60");
  await expectSound(phone, glasshouse);
  await phone.evaluate(() => dispatchEvent(new Event("lock-the-phone")));
  await track.getByRole("slider").press("End");
  await expectSound(phone, nightDrive);
  await press("nexttrack");
  await expectSound(phone, lowTide);
  await press("previoustrack");
  await expectSound(phone, nightDrive);
  await expectOnScreen(phone, "Night Drive Extended mix");
  await expectOneAtATime(phone);
});

test("a like and I'd play it stay after a reload", async () => {
  await openFeed(phone);
  const track = inFeed(phone, "Night Drive");
  const like = track.getByRole("button", { name: /Like$/ });
  const wouldPlay = track.getByRole("button", { name: "I'd play it" });
  await like.click();
  await wouldPlay.click();
  await expect(wouldPlay).toHaveAttribute("aria-pressed", "true");
  await expect(like).toHaveAttribute("aria-pressed", "true");
  await phone.reload();
  await expect(phone.getByRole("feed")).toBeFocused();
  await expect(like).toHaveAttribute("aria-pressed", "true");
  await expect(wouldPlay).toHaveAttribute("aria-pressed", "true");
  await shot(phone, "liked-phone");
  await like.click();
  await expect(like).toHaveAttribute("aria-pressed", "false");
  // Two quick presses on the cover are a like too, and the sound goes on.
  await track.locator("[class*=cover]").first().dblclick();
  await expect(like).toHaveAttribute("aria-pressed", "true");
  await expectSound(phone, nightDrive);
  await phone.reload();
  await expect(phone.getByRole("feed")).toBeFocused();
  await expect(like).toHaveAttribute("aria-pressed", "true");
  await expect(wouldPlay).toHaveAttribute("aria-pressed", "true");
});

test("Not for me takes a track away, and the settings bring it back", async () => {
  await openFeed(computer);
  await computer.keyboard.press("Space");
  await expectSound(computer, nightDrive);
  const hide = async () => {
    await inFeed(computer, "Night Drive").getByRole("button", { name: "More for" }).click();
    await computer
      .getByRole("dialog")
      .getByRole("button", { name: /^Not for me/ })
      .click();
    await expect(computer.getByText("You won't see Night Drive again.")).toBeVisible();
    await expectOnScreen(computer, "Glasshouse");
    await expectSound(computer, glasshouse);
  };
  await hide();
  await shot(computer, "hidden-computer");
  await computer.getByRole("button", { name: "Undo" }).click();
  await expect(computer.getByText("You won't see Night Drive again.")).toHaveCount(0);
  await expectOnScreen(computer, "Night Drive Extended mix");
  await expectSound(computer, nightDrive);
  await hide();
  // The keyboard is still in the feed.
  await computer.keyboard.press("ArrowDown");
  await expectOnScreen(computer, "Low Tide");

  await computer.reload();
  await expect(computer.getByRole("feed")).toBeFocused();
  await expectOnScreen(computer, "Glasshouse");
  await expect(computer.getByRole("heading", { name: /^Night Drive/ })).toHaveCount(0);
  await computer.getByRole("link", { name: "You", exact: true }).click();
  const hidden = computer.getByRole("region", { name: "Tracks you don't want to see" });
  await expect(hidden.getByText("Your feed leaves out 1 track")).toBeVisible();
  await hidden.getByRole("button", { name: "Show them again" }).click();
  await expect(hidden.getByText("Your feed shows them again.")).toBeVisible();
  await expect(hidden.getByRole("heading")).toBeFocused();
  await computer.goBack();
  // The feed that was left is still where it was, and has the track again at its end.
  await expectOnScreen(computer, "Glasshouse");
  await expect(
    computer.locator('[role="feed"] > article').filter({ hasText: "Night Drive" }),
  ).toHaveAttribute("aria-posinset", "3");
  await expect(computer.getByRole("feed")).toBeFocused();
  await computer.keyboard.press("ArrowDown");
  await expectOnScreen(computer, "Low Tide");
  await computer.keyboard.press("ArrowDown");
  await expectOnScreen(computer, "Night Drive Extended mix");
  await computer.goto(NEWEST);
  await expectOnScreen(computer, "Night Drive Extended mix");
  await expectOneAtATime(computer);
});

test("sharing gives the address of the track, and nothing else", async () => {
  await phone.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await phone.addInitScript(() => {
    const shared: unknown[] = [];
    Object.assign(window, { shared });
    navigator.share = async (what) => void shared.push(what);
  });
  await openFeed(phone, `${NEWEST}&track=${glasshouse}`);
  await inFeed(phone, "Glasshouse").getByRole("button", { name: "More for Glasshouse" }).click();
  const more = phone.getByRole("dialog");
  await expect(more.getByRole("listitem")).toHaveText([
    /^Ask for a download/,
    /^Keep/,
    "Share",
    /^Not for me/,
    /^Report/,
  ]);
  await expect(more.getByText("Mira Sol")).toBeVisible();
  await shot(phone, "more-phone");
  const share = more.getByRole("button", { name: "Share" });
  await share.press("Enter");
  await expect(more.getByRole("button", { name: "Copy the link" })).toBeFocused();
  // One step back, and the keyboard stands where it was.
  await more.getByRole("button", { name: "Back" }).click();
  await expect(share).toBeFocused();
  await share.click();
  await expect(more).toHaveAccessibleName("Share Glasshouse");
  await shot(phone, "share-phone");
  const address = `${E2E_MAIL_BASE_URL}/pool?track=${glasshouse}`;
  await more.getByRole("button", { name: "Copy the link" }).click();
  await expect(more.getByText("Copied", { exact: true })).toBeVisible();
  expect(await phone.evaluate(() => navigator.clipboard.readText())).toBe(address);
  await more.getByRole("button", { name: "Send it with another app" }).click();
  expect(await phone.evaluate(() => (window as unknown as { shared: unknown[] }).shared)).toEqual([
    { url: address },
  ]);
  // A browser that does not let the page copy: it says so, and marks the link.
  await phone.evaluate(() => {
    navigator.clipboard.writeText = () => Promise.reject(new DOMException("no", "NotAllowedError"));
  });
  await more.getByRole("button", { name: "Copy the link" }).click();
  await expect(more.getByText(/^That did not work\. The link above is marked/)).toBeVisible();
  expect(await phone.evaluate(() => String(getSelection()))).toBe(address);
  await shot(phone, "copy-failed-phone");
  await phone.setViewportSize(SMALL_PHONE);
  await expect
    .poll(() => phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth))
    .toBeLessThanOrEqual(0);
  await phone.setViewportSize(PHONE);
  await phone.keyboard.press("Escape");
  await expect(more).toHaveCount(0);
});

test("a shared link leads through the sign-up to its track, which nothing names before", async ({
  browser,
}) => {
  test.slow();
  // Its own address: the sign-ins of other specs count towards the same limit.
  const stranger = await browser.newPage({
    viewport: PHONE,
    extraHTTPHeaders: { "X-Forwarded-For": "203.0.113.83" },
  });
  await openPage(stranger);
  const told: string[] = [];
  const asked: string[] = [];
  const reads: Promise<void>[] = [];
  stranger.on("response", (response) => {
    asked.push(new URL(response.url()).pathname);
    if (!/html|component|json/.test(response.headers()["content-type"] ?? "")) return;
    reads.push(
      response.text().then(
        (text) => void told.push(text),
        () => undefined,
      ),
    );
  });
  const expectNothingTold = async () => {
    expect(await stranger.title()).not.toMatch(/Glasshouse|Mira Sol|Nova Lights/);
    await Promise.all(reads);
    expect(told.length).toBeGreaterThan(0);
    for (const text of told) expect(text).not.toMatch(/Glasshouse|Mira Sol|Nova Lights/);
    expect(asked.filter((path) => path.startsWith("/pool/tracks"))).toEqual([]);
    await expectSilence(stranger);
  };

  await stranger.goto(`/pool?track=${glasshouse}`);
  await expect(stranger).toHaveURL(/\/sign-up\/listener\?shared=1$/);
  await expect(stranger).toHaveTitle(/A track in the LinkTrack pool/);
  await expect(stranger.getByText("Somebody shared a new track with you.")).toBeVisible();
  // What a messenger shows of the link.
  await expect(stranger.locator('meta[property="og:title"]')).toHaveAttribute(
    "content",
    "A track in the LinkTrack pool",
  );
  await shot(stranger, "shared-signed-out-phone");
  await expectNothingTold();
  for (const file of ["audio", "artwork"]) {
    const answer = await stranger.request.get(`/pool/tracks/${glasshouse}/${file}`);
    expect(answer.status(), file).toBe(404);
  }

  const email = `ines-${Date.now()}@example.com`;
  const password = "ines-long-password-123";
  await stranger.getByLabel("Your name").fill("Ines Example");
  await stranger.getByLabel("Email").fill(email);
  await stranger.getByLabel("Password").fill(password);
  await stranger.getByRole("button", { name: "Create account" }).click();
  await expect(stranger.getByRole("heading", { name: "Check your inbox" })).toBeVisible();
  const message = await waitForMessage(`to:"${email}" subject:"Confirm your email for LinkTrack"`);
  await deleteMessages([message.id]);
  expect(message.text).not.toMatch(/Glasshouse|Mira Sol|Nova Lights/);
  await stranger.goto(/https?:\/\/\S+/.exec(message.text)![0]);
  await stranger.goto("/sign-in");
  await stranger.getByLabel("Email").fill(email);
  await stranger.getByLabel("Password").fill(password);
  await stranger.getByRole("button", { name: "Sign in" }).click();

  await expect(stranger.getByRole("heading", { name: "Tell us who you are" })).toBeVisible();
  await expect(stranger).toHaveURL(new RegExp(`/pool\\?track=${glasshouse}$`));
  await stranger.getByLabel("I am a").selectOption({ label: "DJ" });
  await expectNothingTold();
  await stranger.getByRole("button", { name: "Continue" }).click();
  await expectOnScreen(stranger, "Glasshouse");
  expect(await stranger.title()).not.toContain("Glasshouse");
  await stranger.getByRole("button", { name: "Play Glasshouse" }).click();
  await expectSound(stranger, glasshouse);

  // Once: the next visit begins as always.
  await stranger.goto("/pool");
  await expect(stranger).toHaveURL(/\/pool$/);
  await stranger.goto(NEWEST);
  await expectOnScreen(stranger, "Night Drive Extended mix");
  await stranger.close();
});

test("a listener reads three numbers, and the artist all of them, without a name", async () => {
  // What this listener heard in the tests before.
  await queryMail("delete from pool_listen where user_id = $1 and not counted", [listenerId]);
  const answer = await phone.goto(`${NEWEST}&track=${nightDrive}`);
  const track = inFeed(phone, "Night Drive");
  await expect(track.getByText("8 listeners", { exact: true })).toBeVisible();
  const like = track.getByRole("button", { name: /Like$/ });
  await expect(like).toHaveText("5Like");
  await expect(track.getByRole("button", { name: /I'd play it$/ })).toHaveText("3I'd play it");
  await like.click();
  await expect(like).toHaveText("6Like");
  await like.click();
  await expect(like).toHaveText("5Like");
  await expect(phone.getByRole("button", { name: "See all numbers" })).toHaveCount(0);
  await swipe(phone);
  await expect(inFeed(phone, "Glasshouse").getByText("Few people know this one yet")).toBeVisible();
  await expect(inFeed(phone, "Glasshouse").getByRole("button", { name: /Like$/ })).toHaveText(
    "Like",
  );
  // Not in the page either, where somebody could look for it.
  expect(await answer!.text()).not.toContain("heardMost");
  expect(await phone.content()).not.toContain("heardMost");

  await artist.goto(NEWEST);
  await openPage(artist);
  await artist.getByLabel("I am a").selectOption({ label: "Producer" });
  await artist.getByRole("button", { name: "Continue" }).click();
  await expectOnScreen(artist, "Night Drive Extended mix");
  const own = inFeed(artist, "Night Drive");
  await expect(own.getByText("8 listeners")).toBeVisible();
  await expect(own.getByText("Would play", { exact: true })).toBeVisible();
  // Nothing to press on their own track.
  await expect(own.getByRole("button", { name: /Like|I'd play it|Message/ })).toHaveCount(0);
  await own.getByRole("button", { name: "See all numbers" }).click();
  const numbers = artist.getByRole("dialog", { name: "Numbers for Night Drive" });
  for (const text of [
    "listened8",
    "liked it5",
    "would play it3",
    "Heard the short8",
    "Went on to the full track4",
    "Heard three quarters or more2",
    // One label alone would be a name, so the producers join them.
    "DJs4",
    "Others4",
  ]) {
    await expect(numbers).toContainText(text);
  }
  await expect(numbers.getByText(/Producers|Labels/)).toHaveCount(0);
  await shot(artist, "numbers-computer");
  await artist.setViewportSize(PHONE);
  await shot(artist, "numbers-phone");
  await artist.keyboard.press("Escape");
  await shot(artist, "own-phone");
  await own.getByRole("button", { name: "More for Night Drive" }).click();
  const more = artist.getByRole("dialog");
  await expect(more.getByRole("listitem")).toHaveText([/^What listeners can do/, "Share"]);
  await shot(artist, "own-more-phone");
  await more.getByRole("link", { name: /^What listeners can do/ }).click();
  await expect(artist.getByRole("heading", { name: "Track pool" })).toBeVisible();
  await artist.goBack();
  await expect(own.getByRole("button", { name: "See all numbers" })).toBeVisible();
  await expect(more).toHaveCount(0);
  await artist.setViewportSize(COMPUTER);
  await artist.keyboard.press("ArrowDown");
  await inFeed(artist, "Glasshouse").getByRole("button", { name: "See all numbers" }).click();
  await expect(artist.getByText("Fewer than 5 people have listened so far.")).toBeVisible();
  await artist.keyboard.press("Escape");
});

test("the player of the artist's own pages falls silent on the way to the pool", async () => {
  await artist.goto("/tracks");
  await artist.getByRole("button", { name: "Play Glasshouse" }).click();
  const audio = (await artist.locator("audio").elementHandle())!;
  const paused = () => audio.evaluate((element: HTMLAudioElement) => element.paused);
  await expect.poll(paused).toBe(false);
  await artist.getByRole("link", { name: /^Pool/ }).click();
  await expect(artist.getByRole("feed")).toBeVisible();
  expect(await paused()).toBe(true);
});

test("the feed has an end, and begins again from there", async () => {
  await openFeed(phone);
  for (const title of ["Night Drive Extended mix", "Glasshouse", "Low Tide"]) {
    await expectOnScreen(phone, title);
    await swipe(phone);
  }
  await expectOnScreen(phone, "You're up to date");
  await expect(phone.getByText("Next time, the pool starts with the tracks")).toBeVisible();
  await expectSilence(phone);
  await shot(phone, "end-phone");
  // No player is shown here, so no key starts one.
  await phone.keyboard.press("Space");
  await phone.waitForTimeout(300);
  await expectSilence(phone);
  // There is nothing after it.
  await swipe(phone);
  await expectOnScreen(phone, "You're up to date");
  await phone.getByRole("button", { name: "Hear them again" }).click();
  await expectOnScreen(phone, "Night Drive Extended mix");

  await openFeed(computer, `${NEWEST}&genre=deep_house`);
  await expectOnScreen(computer, "Glasshouse");
  await computer.getByRole("button", { name: "Next track" }).focus();
  await computer.keyboard.press("Enter");
  await expectOnScreen(computer, "You're up to date in Deep house");
  await expect(computer.getByRole("button", { name: "Next track" })).toBeDisabled();
  await shot(computer, "end-computer");
  // The button that brought them here is off now. The keyboard still works.
  await computer.keyboard.press("ArrowUp");
  await expectOnScreen(computer, "Glasshouse");
});

test("a track that is taken out while it plays stops, and says that it left", async () => {
  await openFeed(phone, `${NEWEST}&track=${lowTide}`);
  const track = inFeed(phone, "Low Tide");
  await track.getByRole("button", { name: "Play Low Tide" }).click();
  await expectSound(phone, lowTide);
  await queryMail("update pool_entry set closed_at = now() where id = $1", [lowTide]);
  // What the page has of it may be heard, but it counts for nothing any more.
  await track.getByRole("button", { name: /Like$/ }).click();
  await expect(
    track.getByText("This track has left the pool, so that did not count."),
  ).toBeVisible();
  await expect(track.getByRole("button", { name: /Like$/ })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  const sound = await phone.request.get(await fullTrackAddress(lowTide));
  expect(sound.status()).toBe(404);
  // Swiping on works as ever.
  await swipe(phone);
  await expectOnScreen(phone, "Night Drive Extended mix");
  await expectSound(phone, nightDrive);
  await phone.reload();
  await expect(phone.getByRole("feed")).toBeFocused();
  await expect(phone.getByText("This track has left the pool.")).toBeVisible();
  await expectOnScreen(phone, "Night Drive Extended mix");
  await expect(phone.getByRole("heading", { name: "Low Tide" })).toHaveCount(0);

  // Not loaded yet when it left: the sound does not come, and the track says so.
  await queryMail("update pool_entry set closed_at = null where id = $1", [lowTide]);
  const itsSound = `**/pool/tracks/${lowTide}/audio?clip=*`;
  await phone.route(itsSound, async (route) => {
    await queryMail("update pool_entry set closed_at = now() where id = $1", [lowTide]);
    await route.continue();
  });
  await openFeed(phone, `${NEWEST}&track=${lowTide}`);
  await expectOnScreen(phone, "Low Tide");
  await track.getByRole("button", { name: "Play Low Tide" }).click();
  await expect(track.getByText("This track did not load.")).toBeVisible();
  await expectSilence(phone);
  await phone.unroute(itsSound);

  // Its time ends while it plays: the page knows when, and stops by itself.
  await queryMail(
    "update pool_entry set closed_at = null, ends_at = now() + interval '5 seconds' where id = $1",
    [lowTide],
  );
  await openFeed(phone, `${NEWEST}&track=${lowTide}`);
  await track.getByRole("button", { name: "Play Low Tide" }).click();
  await expectSound(phone, lowTide);
  // Five seconds from above: longer than the usual wait, also on a busy computer.
  await expect(track.getByText("This track has left the pool.")).toBeVisible({ timeout: 15_000 });
  await expectSilence(phone);
  await expect(track.getByRole("button", { name: "Play Low Tide" })).toHaveCount(0);
  await shot(phone, "left-phone");
});

test("more tracks come before the end, each of them once", async () => {
  const names = Array.from({ length: 11 }, (_, n) => `Sketch ${String.fromCharCode(65 + n)}`);
  for (const [n, title] of names.entries()) {
    await putInFeed(workspaceId, { title, genres: ["ambient"], seconds: 6, hoursAgo: 30 + n });
  }
  await computer.emulateMedia({ reducedMotion: "reduce" });
  // The first answer is lost: the feed says so, and asks again on a press.
  let lost = 0;
  await computer.route(`**${NEWEST}&genre=ambient`, (route) => {
    if (route.request().method() !== "POST" || lost > 0) return route.fallback();
    lost += 1;
    return route.abort();
  });
  await openFeed(computer, `${NEWEST}&genre=ambient`);
  const seen: string[] = [];
  for (const [n, title] of names.entries()) {
    if (n === 8 && lost > 0) {
      const again = computer.getByRole("button", { name: "Try again" });
      if (await again.isVisible()) await again.click();
    }
    await expectOnScreen(computer, title);
    seen.push(await titleOnScreen(computer));
    await computer.keyboard.press("ArrowDown");
  }
  expect(lost).toBe(1);
  expect(seen).toEqual(names);
  await expectOnScreen(computer, "You're up to date in Ambient");
  await computer.unroute(`**${NEWEST}&genre=ambient`);

  // Another page and back: what was pressed on a track far down still shows.
  const last = inFeed(computer, "Sketch K");
  const like = last.getByRole("button", { name: /Like$/ });
  await computer.keyboard.press("ArrowUp");
  await expectOnScreen(computer, "Sketch K");
  await like.click();
  await expect(like).toHaveAttribute("aria-pressed", "true");
  await computer.getByRole("link", { name: "You", exact: true }).click();
  await expect(computer.getByRole("heading", { name: "Listener settings" })).toBeVisible();
  await computer.getByRole("link", { name: "Pool", exact: true }).click();
  await computer.getByRole("link", { name: "New", exact: true }).click();
  await expect(computer).toHaveURL(/order=new/);
  // What this listener has not heard yet comes first.
  await expectOnScreen(computer, "Sketch A");
  await computer.getByRole("button", { name: "Genre", exact: true }).click();
  await computer
    .getByRole("dialog")
    .getByRole("link", { name: /^Ambient/ })
    .click();
  await expect(computer).toHaveURL(/genre=ambient/);
  await expect(computer.getByRole("dialog")).toHaveCount(0);
  await expect(computer.getByRole("button", { name: "Ambient", exact: true })).toBeVisible();
  await computer.getByRole("feed").focus();
  await expect(async () => {
    if ((await titleOnScreen(computer)) !== "Sketch K") {
      await computer.keyboard.press("ArrowDown");
    }
    expect(await titleOnScreen(computer)).toBe("Sketch K");
  }).toPass();
  await expect(like).toHaveAttribute("aria-pressed", "true");
  await computer.emulateMedia({ reducedMotion: null });
  await queryMail("delete from pool_entry where title like 'Sketch %'");
});

test("a filter for tempo and key leaves what mixes, and can be taken off", async () => {
  const filter = (page: Page) => page.getByRole("button", { name: "Filter", exact: true });
  await openFeed(phone);
  await expect(phone.getByRole("button", { name: "Genre", exact: true })).toBeVisible();
  // Two tracks say both: eight more, and the filter is there.
  await expect(filter(phone)).toHaveCount(0);
  for (let index = 1; index <= 8; index += 1) {
    await putInFeed(workspaceId, {
      title: `Loop ${index}`,
      bpm: index === 1 ? 62 : 90,
      musicalKey: index === 1 ? "8B" : "F# major",
      genres: ["house"],
      seconds: 60,
      hoursAgo: 5 + index,
    });
  }
  // Heard before, as the others are: the newest comes first.
  await queryMail(
    `insert into pool_listen (entry_id, workspace_id, user_id, day, played, counted)
     select id, workspace_id, $1, current_date - 1, true, true from pool_entry where title like 'Loop %'`,
    [listenerId],
  );
  await openFeed(phone);
  await filter(phone).click();
  const sheet = phone.getByRole("dialog");
  await expect(sheet.getByRole("link", { name: /^House/ })).toBeVisible();
  await shot(phone, "filter-phone");
  await phone.setViewportSize(SMALL_PHONE);
  await shot(phone, "filter-small");
  await phone.setViewportSize(PHONE);

  // Error state: what cannot be read is said at its field, and stays there.
  const [tempo, key] = [sheet.getByLabel("BPM"), sheet.getByLabel("Key")];
  await tempo.fill("12");
  await key.fill("loud");
  await sheet.getByRole("button", { name: "Show these tracks" }).click();
  await expect(tempo).toBeFocused();
  await expect(sheet.getByText("Enter a number from 40 to 250.")).toBeVisible();
  await expect(sheet.getByText("We do not know this key.")).toBeVisible();
  await shot(phone, "filter-wrong-phone");
  await tempo.fill("124");
  await key.fill("a minor");
  await key.press("Enter");

  // Night Drive is at 124 in A minor, and Loop 1 at half of it in C major.
  await expect(phone).toHaveURL(/bpm=124&key=8A&order=new/);
  await expect(phone.getByRole("button", { name: "124 BPM · 8A" })).toBeVisible();
  await expectOnScreen(phone, /^Night Drive/);
  await shot(phone, "filtered-phone");
  await phone.setViewportSize(SMALL_PHONE);
  await shot(phone, "filtered-small");
  await phone.evaluate(() => (document.documentElement.dir = "rtl"));
  await shot(phone, "filtered-small-rtl");
  await phone.setViewportSize(PHONE);
  await openFeed(phone, "/pool?bpm=124&key=8A&order=new");
  await phone.getByRole("feed").press("ArrowDown");
  await expectOnScreen(phone, "Loop 1");
  await phone.getByRole("feed").press("ArrowDown");
  await expectOnScreen(phone, "Those were all the tracks that fit");
  await shot(phone, "filter-end-phone");

  // The Top 10 leaves it alone and keeps it, and a genre goes together with it.
  const order = phone.getByRole("navigation", { name: "Order" });
  await order.getByRole("link", { name: "Top 10" }).click();
  await expect(phone).toHaveURL(/key=8A&order=top/);
  await filter(phone).click();
  await expect(sheet.getByText(/^The Top 10 is the same for everybody/)).toBeVisible();
  await sheet.getByRole("button", { name: "Close" }).click();
  await order.getByRole("link", { name: "New" }).click();
  await phone.getByRole("button", { name: "124 BPM · 8A" }).click();
  await sheet.getByRole("link", { name: "House", exact: true }).click();
  await expect(phone.getByRole("button", { name: "House · 124 BPM · 8A" })).toBeVisible();
  await expectOnScreen(phone, "Loop 1");

  await openFeed(computer, "/pool?bpm=200&order=new");
  await expectOnScreen(computer, "No track fits right now.");
  await shot(computer, "filter-none-computer");
  await computer.getByRole("link", { name: "Any tempo and key" }).click();
  await expectOnScreen(computer, /^Night Drive/);
  await expect(computer).toHaveURL(/\/pool\?order=new$/);
  await filter(computer).click();
  await shot(computer, "filter-computer");
  await queryMail("delete from pool_entry where title like 'Loop %'");
});

test("everything fits, also on the smallest phone, on its side and from right to left", async () => {
  await putInFeed(workspaceId, {
    title: "The Unreasonably Long Night Above Northern Lighthouses",
    version: "Avery Bloom’s Sunrise Reconstruction",
    artist: "Nova Lights, Avery Bloom and the Lighthouse Ensemble",
    bpm: 174,
    musicalKey: "F sharp minor",
    genres: ["melodic_techno", "progressive_house", "minimal_house"],
    seconds: 60,
    hoursAgo: 0,
    artwork: true,
  });
  await queryMail(
    `update track_audio set duration_ms = 754000
     where track_id = (select track_id from pool_entry where title like 'The Unreasonably%')`,
  );
  await openFeed(phone);
  const upright = [568, 520, 480].map((height) => ({ width: 320, height }));
  // Also while the browser's own bars are open.
  const onSide = [
    { width: 844, height: 390 },
    { width: 667, height: 375 },
    { width: 667, height: 331 },
  ];
  for (const title of [/^The Unreasonably/, /^Night Drive/, /^Glasshouse/, /^Low Tide/]) {
    await expectOnScreen(phone, title);
    for (const size of [SMALL_PHONE, ...upright, PHONE, ...onSide]) await expectToFit(phone, size);
    // The whole track has one button more, and a longer time.
    await phone.locator('[role="feed"] > article:not([inert])').getByText("Full track").click();
    await expectToFit(phone, SMALL_PHONE);
    await phone.setViewportSize(PHONE);
    await expectOnScreen(phone, title);
    await phone.getByRole("feed").press("ArrowDown");
  }
  await openFeed(computer);
  for (const height of [900, 780, 720, 600, 562, 500]) {
    await expectToFit(computer, { width: 1280, height });
  }
  await expectToFit(computer, { width: 768, height: 1024 });
  await computer.setViewportSize({ width: 1280, height: 720 });
  await shot(computer, "long-laptop");
  await computer.setViewportSize(COMPUTER);

  await openFeed(phone);
  await phone.setViewportSize(SMALL_PHONE);
  await shot(phone, "long-small");
  await phone.setViewportSize({ width: 844, height: 390 });
  await shot(phone, "long-side");
  await phone.setViewportSize({ width: 667, height: 331 });
  await shot(phone, "long-side-low");
  await phone.setViewportSize({ width: 320, height: 480 });
  await shot(phone, "long-small-low");
  await phone.setViewportSize({ width: 844, height: 390 });
  await phone.evaluate(() => (document.documentElement.dir = "rtl"));
  await shot(phone, "long-side-rtl");
  await phone.setViewportSize(SMALL_PHONE);
  await shot(phone, "long-small-rtl");
  await phone.setViewportSize(PHONE);
  await queryMail("delete from pool_entry where title like 'The Unreasonably%'");
});

test("without motion for who wants none", async () => {
  await computer.emulateMedia({ reducedMotion: "reduce" });
  await openFeed(computer);
  await computer.keyboard.press("Space");
  await expectSound(computer, nightDrive);
  /** Where the feed stands right after a press, in screens. */
  const places = await computer.evaluate(async () => {
    const feed = document.querySelector('[role="feed"]')!;
    feed.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    const seen: number[] = [];
    for (let frame = 0; frame < 20; frame += 1) {
      await new Promise(requestAnimationFrame);
      seen.push(feed.scrollTop / feed.clientHeight);
    }
    return seen;
  });
  expect(places.filter((place) => !Number.isInteger(place))).toEqual([]);
  await expectOnScreen(computer, "Glasshouse");
  await expectSound(computer, glasshouse);
  await inFeed(computer, "Glasshouse").getByRole("button", { name: "Full track" }).click();
  await inFeed(computer, "Glasshouse").getByRole("button", { name: "More for" }).click();
  await expect(computer.getByRole("dialog")).toBeVisible();
  // A colour that fades, and a hint that shows for a while, are no motion.
  const moving = await computer.evaluate(() =>
    document
      .getAnimations()
      .filter(({ playState }) => playState === "running")
      .flatMap(({ effect }) => (effect instanceof KeyframeEffect ? effect.getKeyframes() : []))
      .flatMap((frame) => Object.keys(frame))
      .filter((what) => /transform|translate|scale|rotate|top|left|height|width/.test(what)),
  );
  expect(moving).toEqual([]);
  await computer.keyboard.press("Escape");
  await computer.emulateMedia({ reducedMotion: null });
});

test("everything can be reached by keyboard, and the focus always shows", async () => {
  for (const [page, title] of [
    [computer, "Night Drive"],
    [phone, "Night Drive"],
  ] as const) {
    await page.goto(NEWEST);
    await expectOnScreen(page, /^Night Drive/);
    // The feed has the focus from the start, without a ring around the whole screen.
    expect(await page.getByRole("feed").evaluate((box) => box.matches(":focus-visible"))).toBe(
      false,
    );
    // It takes the focus once, when the page is ready.
    await expect(page.getByRole("feed")).toBeFocused();
    const order = page.getByRole("navigation", { name: "Order" });
    await order.getByRole("link").first().focus();
    const reached: string[] = [];
    for (let press = 0; press < 40; press += 1) {
      const now = await page.evaluate(() => {
        const at = document.activeElement;
        if (!(at instanceof HTMLElement) || at === document.body) return null;
        const look = () => {
          const { boxShadow, outlineStyle } = getComputedStyle(at);
          return `${boxShadow} ${outlineStyle}`;
        };
        const on = look();
        const box = at.getBoundingClientRect();
        at.blur();
        const off = look();
        at.focus({ preventScroll: true });
        return {
          name: at.getAttribute("aria-label") ?? at.textContent ?? "",
          shows: on !== off,
          inside:
            box.top >= -4 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth,
        };
      });
      if (now === null || reached.includes(now.name)) break;
      reached.push(now.name);
      expect(now, now.name).toMatchObject({ shows: true, inside: true });
      await page.keyboard.press("Tab");
    }
    expect(reached).toEqual(
      expect.arrayContaining([
        "For you",
        "New",
        "Top 10",
        "Ending soon",
        "Genre",
        "Tracks in the pool",
        "Melodic techno",
        "Techno",
        "5Like",
        "3I'd play it",
        `Message about ${title}`,
        `More for ${title}`,
        `Play ${title}`,
        `Position in ${title}`,
        "Short",
        "Full track",
        "Next track",
      ]),
    );
    // Nothing of the track below, which nobody sees.
    expect(reached.join()).not.toContain("Glasshouse");
  }

  // Each window opens, holds the focus, closes with Escape and gives the focus back.
  const track = inFeed(computer, "Night Drive");
  for (const [button, dialog] of [
    [track.getByRole("button", { name: "More for Night Drive" }), "Night Drive"],
    [track.getByRole("button", { name: "Message about Night Drive" }), "Avery Bloom"],
    [computer.getByRole("button", { name: "Genre", exact: true }), "Pick a genre"],
  ] as const) {
    await button.focus();
    await computer.keyboard.press("Enter");
    const open = computer.getByRole("dialog");
    await expect(open).toBeVisible();
    if (dialog !== "Avery Bloom") await expect(open).toHaveAccessibleName(dialog);
    for (let press = 0; press < 12; press += 1) {
      await computer.keyboard.press("Tab");
      expect(await open.evaluate((box) => box.contains(document.activeElement)), dialog).toBe(true);
    }
    await computer.keyboard.press("Escape");
    await expect(open).toHaveCount(0);
    await expect(button).toBeFocused();
  }
});

test("the feed begins with For you, says how it works, and learns only while it may", async () => {
  await openFeed(phone, "/pool");
  const tabs = phone.getByRole("navigation", { name: "Order" });
  await expect(tabs.getByRole("link", { name: "For you" })).toHaveAttribute("aria-current", "page");
  const seen = new Set<string>();
  for (let track = 0; track < 3; track += 1) {
    const title = await titleOnScreen(phone);
    seen.add(title);
    await phone.keyboard.press("ArrowDown");
    await expect.poll(() => titleOnScreen(phone)).not.toBe(title);
  }
  expect([...seen].sort()).toEqual(["Glasshouse", "Low Tide", "Night Drive Extended mix"]);
  await expectOnScreen(phone, "You're up to date");
  await phone.getByText("How this order works").click();
  await expect(phone.getByText("Nobody can pay for a place.")).toBeVisible();
  await shot(phone, "for-you-rules-phone");

  const learns = async () => {
    const [row] = await queryMail<{ learns: boolean }>(
      "select feed_learns as learns from listener_profile where user_id = $1",
      [listenerId],
    );
    return row!.learns;
  };
  expect(await learns()).toBe(true);
  await phone.getByRole("link", { name: "stop it from learning" }).click();
  await phone.getByRole("button", { name: "Stop learning" }).click();
  await expect(phone.getByText("What you swiped past is deleted.")).toBeVisible();
  expect(await learns()).toBe(false);
  await phone.reload();
  await expect(phone.getByText("It does not remember what you swipe past.")).toBeVisible();
  await phone.getByRole("button", { name: "Start learning" }).click();
  await expect(phone.getByText("Your feed learns from now on.")).toBeVisible();
  expect(await learns()).toBe(true);

  // Artists do not find their own tracks there.
  await openFeed(artist, "/pool");
  await expectOnScreen(artist, "No track here right now.");
});

test("no name of a track or an artist gets out of the pool's pages", async ({ browser }) => {
  await openFeed(computer);
  await computer.keyboard.press("Space");
  await expectSound(computer, nightDrive);
  expect(await computer.title()).not.toMatch(/Night Drive|Avery Bloom|Nova Lights/);
  expect(computer.url()).toMatch(/\/pool\?order=new$/);
  // Nothing on the page leads to the file, the artist's account or the track itself.
  const html = await computer.content();
  const [{ id: trackId } = { id: "" }] = await queryMail<{ id: string }>(
    "select track_id as id from pool_entry where id = $1",
    [nightDrive],
  );
  for (const secret of [workspaceId, trackId, "master.wav", ".mp3", "cover.jpg"]) {
    expect(html).not.toContain(secret);
  }
  // Somebody who is not signed in learns the same of a track that is there and one that never was.
  const stranger = await browser.newPage();
  for (const id of [nightDrive, "7f1d1c4e-2f43-4a59-9d0a-0f4b8a2d6c11"]) {
    const answer = await stranger.request.get(`/pool?track=${id}`, { maxRedirects: 0 });
    expect(answer.status()).toBe(307);
    expect(answer.headers().location).toMatch(/\/sign-up\/listener\?shared=1$/);
  }
  await stranger.close();
});

test("pictures of the feed, dark and light", async () => {
  test.skip(!SHOTS, "only to look at them");
  await openFeed(computer);
  await shot(computer, "first-computer");
  await computer.keyboard.press("Space");
  await computer.waitForTimeout(3200);
  await shot(computer, "plays-computer");
  await inFeed(computer, "Night Drive").getByRole("button", { name: "More for" }).click();
  await shot(computer, "more-computer");
  await computer.keyboard.press("Escape");
  await openFeed(phone);
  await phone.getByRole("button", { name: "Genre", exact: true }).click();
  await shot(phone, "genre-phone");
  await phone.keyboard.press("Escape");
  await phone.setViewportSize(SMALL_PHONE);
  await phone.getByRole("button", { name: "Play Night Drive" }).click();
  await phone.waitForTimeout(3200);
  await shot(phone, "plays-small");
  await phone.setViewportSize(PHONE);
  await queryMail(
    `insert into pool_chart (entry_id, workspace_id, points, worked_out_at)
     select id, workspace_id, 12, now() from pool_entry where workspace_id = $1`,
    [workspaceId],
  );
  await openFeed(phone, "/pool?order=top");
  await shot(phone, "top-phone");

  await queryMail(`update "user" set app_theme = 'daylight' where id = $1`, [listenerId]);
  await openFeed(phone);
  await phone.getByRole("button", { name: "Play Night Drive" }).click();
  await phone.waitForTimeout(3200);
  await shot(phone, "light-phone");
  await openFeed(computer);
  await shot(computer, "light-computer");
  await queryMail(`update "user" set app_theme = 'studio' where id = $1`, [listenerId]);
});

test("an empty pool says so, and offers nothing to play", async () => {
  await queryMail("delete from pool_entry");
  await openFeed(phone);
  await expect(phone.getByText("There are no tracks yet.")).toBeVisible();
  await expectOnScreen(phone, "No track here right now.");
  await expect(phone.getByRole("button", { name: /^Play / })).toHaveCount(0);
  await expect(phone.getByRole("button", { name: "Hear them again" })).toHaveCount(0);
  await shot(phone, "empty-phone");
  await expectToFit(phone, SMALL_PHONE);
  await phone.setViewportSize(PHONE);

  await openFeed(computer);
  await expect(computer.getByRole("button", { name: "Previous track" })).toBeDisabled();
  await expect(computer.getByRole("button", { name: "Next track" })).toBeDisabled();
  await computer.keyboard.press("Space");
  await computer.keyboard.press("ArrowDown");
  await expectOnScreen(computer, "No track here right now.");
  await expectSilence(computer);
});
