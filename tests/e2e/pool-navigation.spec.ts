import { mkdirSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { E2E_MAIL_BASE_URL } from "./config";
import { pulseWav } from "./support/audio";
import { becomeListener } from "./support/listener";
import { queryMail } from "./support/mail-database";
import { signInAsNewMember } from "./support/member";
import { menuButton, openMenu, signOut } from "./support/person-menu";
import { openFeed, putInFeed } from "./support/pool-feed";

// Runs against the second instance (playwright.config.ts), where the pool is
// open. The bars of the artist app stay in their place in the pool, and only
// what is in them changes (#374). Fictional people only.
const PHONE = { width: 390, height: 844 };
const SMALL_PHONE = { width: 320, height: 568 };
const COMPUTER = { width: 1280, height: 900 };
/** Set to a folder to keep pictures of the screens. */
const SHOTS = process.env.POOL_SCREENSHOTS;
const PLACES = ["Feed", "Private", "Inbox", "Saved", "Listener account"];

/** An artist who also listens, on a phone and on a computer. */
let phone: Page;
let computer: Page;
/** An artist without a listener side, and a listener without an artist side. */
let onlyArtist: Page;
let onlyListener: Page;
let artistWorkspace: string;
let chatId: string;

test.beforeAll(async ({ browser }) => {
  await queryMail("delete from pool_entry");
  const asArtist = async (page: Page, name: string) => {
    const member = await signInAsNewMember(page, {
      ownWorkspace: true,
      secondInstance: true,
      emailVerified: true,
      name,
    });
    await queryMail("insert into artist_profile (workspace_id, display_name) values ($1, $2)", [
      member.workspaceId,
      name,
    ]);
    return member;
  };
  const baseURL = E2E_MAIL_BASE_URL;
  computer = await browser.newPage({ baseURL, viewport: COMPUTER });
  const { userId, workspaceId } = await asArtist(computer, "Nova Lights");
  await queryMail(
    "insert into listener_profile (user_id, public_name, role) values ($1, 'Nova', 'producer')",
    [userId],
  );
  phone = await browser.newPage({
    baseURL,
    viewport: PHONE,
    hasTouch: true,
    isMobile: true,
    storageState: await computer.context().storageState(),
  });
  await putInFeed(workspaceId, {
    title: "Night Drive",
    artist: "Nova Lights",
    bpm: 124,
    musicalKey: "A minor",
  });
  await putInFeed(workspaceId, { title: "Low Tide", hoursAgo: 2 });

  onlyListener = await browser.newPage({
    baseURL,
    viewport: PHONE,
    hasTouch: true,
    isMobile: true,
  });
  const listenerId = await becomeListener(onlyListener, "Mara Voss");
  const startChat = async (artistWorkspace: string) => {
    const [chat] = await queryMail<{ id: string }>(
      "insert into pool_chat (workspace_id, listener_user_id) values ($1, $2) returning id",
      [artistWorkspace, listenerId],
    );
    await queryMail(
      `insert into pool_message (chat_id, workspace_id, from_artist, body)
       values ($1, $2, false, 'Is it signed already?')`,
      [chat!.id, artistWorkspace],
    );
    return chat!.id;
  };
  artistWorkspace = workspaceId;
  chatId = await startChat(workspaceId);

  // The pool is not there for an address that nobody confirmed, and the chat still is.
  onlyArtist = await browser.newPage({ baseURL, viewport: PHONE, hasTouch: true, isMobile: true });
  const other = await asArtist(onlyArtist, "Avery Bloom");
  await queryMail('update "user" set email_verified = false where id = $1', [other.userId]);
  await startChat(other.workspaceId);
});
test.afterAll(async () => {
  await queryMail("delete from pool_entry");
  await Promise.all([phone, computer, onlyArtist, onlyListener].map((page) => page.close()));
});

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  // What fades in is there.
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

const openChat = async (page: Page) => {
  await page.goto(`/pool/inbox/${chatId}`);
  await expect(page.getByRole("log").getByText("Is it signed already?")).toBeVisible();
};

test("pictures of both sides, on a phone and on a computer", async () => {
  test.skip(!SHOTS, "only to look at");
  for (const [name, page] of [
    ["phone", phone],
    ["computer", computer],
  ] as const) {
    await page.goto("/tracks");
    await expect(page.getByRole("heading", { name: "Tracks", level: 1 })).toBeVisible();
    await shot(page, `1-artist-app-${name}`);
    await openFeed(page);
    await shot(page, `2-pool-${name}`);
    await page.goto("/pool/inbox");
    await expect(page.getByText("Is it signed already?")).toBeVisible();
    await shot(page, `3-inbox-${name}`);
    await openChat(page);
    await shot(page, `4-chat-${name}`);
    await page.goto("/pool/mine");
    await shot(page, `5-saved-${name}`);
    await page.goto("/pool/settings");
    await shot(page, `6-listener-account-${name}`);
  }
  await openFeed(onlyListener);
  await shot(onlyListener, "7-only-listener-phone");
  await onlyListener.setViewportSize(COMPUTER);
  await shot(onlyListener, "7-only-listener-computer");
  await onlyListener.setViewportSize(PHONE);
  await onlyArtist.goto("/pool/inbox");
  await shot(onlyArtist, "8-artist-with-only-the-inbox-phone");
  await phone.setViewportSize(SMALL_PHONE);
  await openFeed(phone);
  await shot(phone, "9-pool-320x568");
  await phone.evaluate(() => (document.documentElement.dir = "rtl"));
  await shot(phone, "9-pool-320x568-rtl");
  await phone.setViewportSize(PHONE);
});

const top = (page: Page) => page.getByRole("banner");
const tabBar = (page: Page) => page.locator("[data-tab-bar]").filter({ visible: true });
const side = (page: Page) => page.getByRole("complementary");
const items = (menu: Locator) => menu.locator("[role^=menuitem]");
// Artist pages are only there for admins on this instance.
const REST_OF_MENU = ["Light", "Dark", "All themes", "Help", "Sign out"];
const ARTIST_MENU = ["Account", ...REST_OF_MENU];
/** Of an artist who also listens. */
const BOTH_MENU = ["Artist account", "Listener account", ...REST_OF_MENU];
const place = async (part: Locator) => {
  await expect(part).toBeVisible();
  const { x, y, width, height } = (await part.boundingBox())!;
  return [x, y, width, height].map((length) => Math.round(length * 10) / 10);
};

/** Where the bars and what stays in them stand, in pixels. */
async function barsOnPhone(page: Page, way: string) {
  const bar = top(page);
  return {
    top: await place(bar),
    logo: await place(bar.getByRole("link").first()),
    way: await place(bar.getByRole("link", { name: way })),
    person: await place(menuButton(page)),
    tabs: await place(tabBar(page)),
    tab: (await place(tabBar(page).getByRole("link").first())).slice(3),
  };
}
async function barsOnComputer(page: Page, way: string) {
  const bar = side(page);
  return {
    side: await place(bar),
    logo: await place(bar.getByRole("link").first()),
    first: await place(bar.getByRole("navigation").getByRole("link").first()),
    way: await place(bar.getByRole("link", { name: way })),
    help: await place(bar.getByRole("link", { name: "Help" })),
    person: await place(menuButton(page)),
  };
}

/** Every name has its room, on one line. */
async function nameFits(bar: Locator) {
  const tabs = await bar.getByRole("link").all();
  const heights = new Set<number>();
  for (const tab of tabs) {
    heights.add((await place(tab))[3]!);
    expect(await tab.evaluate((link) => link.scrollWidth - link.clientWidth)).toBe(0);
  }
  expect(heights.size).toBe(1);
}

test("no bar moves or changes its height between the artist app and the pool", async () => {
  for (const size of [PHONE, SMALL_PHONE]) {
    await phone.setViewportSize(size);
    await phone.goto("/dashboard");
    const before = await barsOnPhone(phone, "Feed");
    expect(before.tabs[1]! + before.tabs[3]!).toBe(size.height);
    await top(phone).getByRole("link", { name: "Feed" }).click();
    await expect(phone).toHaveURL(/\/pool$/);
    await expect(phone.getByRole("feed")).toBeFocused();
    expect(await barsOnPhone(phone, "My music")).toEqual(before);
    await nameFits(tabBar(phone));
    for (const name of PLACES.slice(1).map((place) => new RegExp(`^${place}`))) {
      await tabBar(phone).getByRole("link", { name }).click();
      await expect(phone.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(tabBar(phone).getByRole("link", { name })).toHaveAttribute(
        "aria-current",
        "page",
      );
      expect(await barsOnPhone(phone, "My music"), String(name)).toEqual(before);
    }
    await top(phone).getByRole("link", { name: "My music" }).click();
    await expect(phone).toHaveURL(/\/dashboard$/);
    expect(await barsOnPhone(phone, "Feed")).toEqual(before);
  }
  await phone.setViewportSize(PHONE);

  await computer.goto("/tracks");
  const before = await barsOnComputer(computer, "Feed");
  await side(computer).getByRole("link", { name: "Feed" }).click();
  await expect(computer.getByRole("feed")).toBeFocused();
  expect(await barsOnComputer(computer, "My music")).toEqual(before);
  await side(computer).getByRole("link", { name: "Saved" }).click();
  await expect(computer).toHaveURL(/\/pool\/mine$/);
  expect(await barsOnComputer(computer, "My music")).toEqual(before);
  await side(computer).getByRole("link", { name: "My music" }).click();
  await expect(computer).toHaveURL(/\/dashboard$/);
  expect(await barsOnComputer(computer, "Feed")).toEqual(before);
});

test("an artist has the same menu on both sides, and a listener can pick light or dark", async () => {
  await openFeed(phone);
  const menu = await openMenu(phone);
  await shot(phone, "2-pool-menu-phone");
  await expect(items(menu)).toHaveText(BOTH_MENU);
  await menu.getByRole("menuitem", { name: "Help" }).tap();
  await expect(phone).toHaveURL(/\/help\?from=%2Fpool$/);
  await openFeed(computer);
  await openMenu(computer);
  await shot(computer, "2-pool-menu-computer");
  await computer.keyboard.press("Escape");

  await openFeed(onlyListener);
  const scheme = () =>
    onlyListener.evaluate(() => getComputedStyle(document.documentElement).colorScheme);
  expect(await scheme()).toBe("dark");
  const theirs = await openMenu(onlyListener);
  await theirs.getByRole("menuitemradio", { name: "Light" }).tap();
  await expect.poll(scheme).toBe("light");
  await shot(onlyListener, "7-only-listener-light-phone");
  await openFeed(onlyListener);
  expect(await scheme()).toBe("light");
  await openMenu(onlyListener);
  await theirs.getByRole("menuitemradio", { name: "Dark" }).tap();
  await expect.poll(scheme).toBe("dark");
  await onlyListener.keyboard.press("Escape");
});

test("the feed fills what the bars leave", async () => {
  for (const size of [PHONE, SMALL_PHONE, { width: 667, height: 375 }]) {
    await phone.setViewportSize(size);
    await openFeed(phone);
    const [, , , topHeight] = await place(top(phone));
    const [, tabTop] = await place(tabBar(phone));
    expect(await place(phone.getByRole("feed"))).toEqual([
      0,
      topHeight,
      size.width,
      Math.round((tabTop! - topHeight!) * 10) / 10,
    ]);
  }
  await phone.setViewportSize(PHONE);
  await openFeed(computer);
  const [, , sideWidth] = await place(side(computer));
  expect(await place(computer.getByRole("feed"))).toEqual([
    sideWidth,
    0,
    COMPUTER.width - sideWidth!,
    COMPUTER.height,
  ]);
  await computer.evaluate(() => (document.documentElement.dir = "rtl"));
  expect((await place(computer.getByRole("feed")))[0]).toBe(0);
  expect((await place(side(computer)))[0]).toBe(COMPUTER.width - sideWidth!);
});

test("who has no artist side sees no way to one, and an artist who never listened has the inbox", async () => {
  await openFeed(onlyListener);
  await expect(tabBar(onlyListener).getByRole("link")).toHaveText([
    /^Feed/,
    /^Private/,
    /^Inbox/,
    /^Saved/,
    /^Listener account/,
  ]);
  await expect(top(onlyListener).getByRole("link", { name: "My music" })).toHaveCount(0);
  const menu = await openMenu(onlyListener);
  await shot(onlyListener, "7-only-listener-menu-phone");
  await expect(items(menu)).toHaveText(["Listener account", "Light", "Dark", "Sign out"]);
  await menu.getByRole("menuitem", { name: "Listener account" }).click();
  await expect(onlyListener).toHaveURL(/\/pool\/settings$/);
  await expect(menu).toHaveCount(0);
  // There is no other account where this would be.
  const main = onlyListener.getByRole("main");
  await expect(main.getByRole("heading", { name: "Notifications" })).toBeVisible();
  await expect(main.getByRole("link", { name: "Password and two-step sign-in" })).toBeVisible();
  await expect(main.getByRole("button", { name: "Sign out" })).toBeVisible();
  await expect(onlyListener.getByRole("navigation", { name: "Your accounts" })).toHaveCount(0);
  await onlyListener.setViewportSize(COMPUTER);
  await expect(side(onlyListener).getByRole("link", { name: "My music" })).toHaveCount(0);
  await expect(side(onlyListener).getByText("Mara Voss")).toBeVisible();
  await onlyListener.setViewportSize(PHONE);

  await onlyArtist.goto("/pool/inbox");
  await expect(tabBar(onlyArtist).getByRole("link")).toHaveAccessibleName(/^Inbox/);
  await expect(tabBar(onlyArtist).getByRole("link")).toHaveAccessibleName(/1 new/);
  await top(onlyArtist).getByRole("link").first().click();
  await expect(onlyArtist).toHaveURL(/\/pool\/inbox$/);
  await openMenu(onlyArtist);
  await expect(items(onlyArtist.getByRole("menu"))).toHaveText(ARTIST_MENU);
  await onlyArtist.keyboard.press("Escape");
  await top(onlyArtist).getByRole("link", { name: "My music" }).click();
  await expect(onlyArtist).toHaveURL(/\/dashboard$/);
});

test("one press leads from either account to the other, and two from any page", async () => {
  const accounts = (page: Page) => page.getByRole("navigation", { name: "Your accounts" });
  const other = (page: Page, name: string) => accounts(page).getByRole("link", { name });
  await phone.goto("/settings/profile");
  await expect(other(phone, "Artist")).toHaveAttribute("aria-current", "true");
  await shot(phone, "11-account-artist-phone");
  const spot = await place(accounts(phone));
  await other(phone, "Listener").tap();
  await expect(phone).toHaveURL(/\/pool\/settings$/);
  await expect(other(phone, "Listener")).toHaveAttribute("aria-current", "true");
  expect(await place(accounts(phone))).toEqual(spot);
  // What counts for both sides is in one place.
  const main = phone.getByRole("main");
  await expect(main.getByRole("heading", { name: "Notifications" })).toHaveCount(0);
  await expect(main.getByRole("button", { name: "Sign out" })).toHaveCount(0);
  await shot(phone, "11-account-listener-phone");
  await main.getByRole("link", { name: "Open artist account" }).tap();
  await expect(phone).toHaveURL(/\/settings\/profile$/);
  await expect(main.getByRole("heading", { name: "Notifications" })).toBeVisible();

  // Every page of the account, and no other one, has the switch.
  await phone.goto("/settings/email");
  await expect(other(phone, "Listener")).toBeVisible();
  for (const address of ["/tracks", "/pool/inbox"]) {
    await phone.goto(address);
    await expect(phone.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(accounts(phone)).toHaveCount(0);
    await (await openMenu(phone)).getByRole("menuitem", { name: "Listener account" }).tap();
    await expect(phone).toHaveURL(/\/pool\/settings$/);
  }

  // The sidebar has both, on both sides.
  const link = (name: string) => side(computer).getByRole("link", { name, exact: true });
  await computer.goto("/contacts");
  await link("Listener account").click();
  await expect(computer).toHaveURL(/\/pool\/settings$/);
  await expect(link("Listener account")).toHaveAttribute("aria-current", "page");
  await shot(computer, "11-account-listener-computer");
  await link("Artist account").click();
  await expect(computer).toHaveURL(/\/settings\/profile$/);
  await shot(computer, "11-account-artist-computer");

  // Who has one account has nothing to switch.
  await onlyArtist.goto("/settings/profile");
  await expect(onlyArtist.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(accounts(onlyArtist)).toHaveCount(0);
  await onlyListener.goto("/pool/settings");
  await expect(onlyListener.getByRole("heading", { name: "Notifications" })).toBeVisible();
  await expect(accounts(onlyListener)).toHaveCount(0);
});

/** At the very end of a page, nothing of it lies under the tab bar, and nothing goes sideways. */
const hidden = (page: Page) =>
  page.evaluate(() => {
    const root = document.documentElement;
    window.scrollTo(0, root.scrollHeight);
    const found: string[] = [];
    if (root.scrollWidth > root.clientWidth) found.push("goes sideways");
    const bar = document.querySelector("[data-tab-bar]")!.getBoundingClientRect();
    const lowest = Math.max(
      ...[...document.querySelectorAll("main *")]
        .filter((part) => part.checkVisibility() && !part.closest("[role=log]"))
        .map((part) => part.getBoundingClientRect().bottom),
    );
    if (bar.height > 0 && lowest > bar.top) found.push(`${lowest - bar.top} px under the bar`);
    for (const link of document.querySelectorAll<HTMLElement>("[data-tab-bar] a, aside a")) {
      if (link.offsetWidth > 0 && link.scrollWidth > link.clientWidth) {
        found.push(`${link.textContent} is cut off`);
      }
    }
    return found;
  });

test("every page of the pool fits between the bars, in both reading directions", async () => {
  for (const address of [
    "/pool/inbox",
    "/pool/inbox?show=notifications",
    `/pool/inbox/${chatId}`,
    "/pool/mine",
    "/pool/settings",
    "/pool/security",
  ]) {
    for (const [page, size] of [
      [phone, SMALL_PHONE],
      [phone, PHONE],
      [computer, COMPUTER],
      [computer, { width: 768, height: 600 }],
    ] as const) {
      await page.setViewportSize(size);
      await page.goto(address);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      for (const dir of ["ltr", "rtl"]) {
        await page.evaluate((value) => (document.documentElement.dir = value), dir);
        await expect.poll(() => hidden(page), `${address} ${size.width} ${dir}`).toEqual([]);
      }
    }
  }
  await phone.setViewportSize(PHONE);
  await computer.setViewportSize(COMPUTER);
});

test("a chat fits the screen, and a phone's keyboard does not lift the tab bar onto its field", async () => {
  for (const [page, size] of [
    [phone, PHONE],
    [computer, COMPUTER],
  ] as const) {
    await openChat(page);
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(size.height);
    await expect(page.getByLabel("Message to Mara Voss")).toBeInViewport({ ratio: 1 });
  }
  const field = phone.getByLabel("Message to Mara Voss");
  await expect(tabBar(phone)).toBeVisible();
  // What is left of the page in a browser that makes it smaller for the keyboard.
  await phone.setViewportSize({ width: PHONE.width, height: 430 });
  await field.tap();
  await expect(field).toBeFocused();
  await expect(tabBar(phone)).toBeHidden();
  await field.fill("Not yet.");
  await expect(field).toBeInViewport({ ratio: 1 });
  const [, fieldTop] = await place(field);
  const [, , , topHeight] = await place(top(phone));
  expect(fieldTop!).toBeGreaterThanOrEqual(topHeight!);
  await shot(phone, "4-chat-with-the-keyboard-open");
  await field.fill("");
  await field.blur();
  await phone.setViewportSize(PHONE);
  await expect(tabBar(phone)).toBeVisible();
});

test("the keyboard goes through the bars in their order", async () => {
  await computer.goto("/pool/mine");
  await side(computer).getByRole("link").first().focus();
  const order = [...PLACES, "Artist account", "My music", "Help", "Menu for Nova Lights"];
  const seen: string[] = [];
  while (seen.length < order.length) {
    await computer.keyboard.press("Tab");
    seen.push(
      await computer.evaluate(() => {
        const at = document.activeElement!;
        return (at.getAttribute("aria-label") ?? at.textContent ?? "").replace(/\d.*/, "");
      }),
    );
  }
  expect(seen).toEqual(order);
  await side(computer).getByRole("link", { name: "Feed" }).focus();
  await computer.keyboard.press("Enter");
  await expect(computer.getByRole("feed")).toBeFocused();
});

test("signing out in the pool asks about what is not sent or still uploading", async () => {
  const question = (name: string) => computer.getByRole("alertdialog", { name });
  // An upload that goes on while its artist looks at the pool.
  const [track] = await queryMail<{ id: string }>(
    "insert into track (workspace_id, title) values ($1, 'Slow Tide') returning id",
    [artistWorkspace],
  );
  await computer.goto(`/tracks/${track!.id}`);
  const devtools = await computer.context().newCDPSession(computer);
  await devtools.send("Network.enable");
  await devtools.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: 20_000,
  });
  await computer
    .locator('input[type="file"]:visible')
    .setInputFiles({ name: "master.wav", mimeType: "audio/wav", buffer: pulseWav(120) });
  await expect(computer.getByRole("complementary", { name: "Uploads" })).toBeVisible();
  await side(computer).first().getByRole("link", { name: "Feed" }).click();
  await expect(computer.getByRole("feed")).toBeFocused();
  // A chat with words that were not sent, on a page that is not on the screen any more.
  await computer.getByRole("link", { name: "Inbox" }).filter({ visible: true }).click();
  await computer
    .getByRole("main")
    .getByRole("link", { name: /Mara Voss/ })
    .click();
  await computer.getByLabel("Message to Mara Voss").fill("Not yet, but");
  await computer
    .getByRole("link", { name: "Listener account", exact: true })
    .filter({ visible: true })
    .click();
  await expect(computer).toHaveURL(/\/pool\/settings$/);

  await signOut(computer);
  await shot(computer, "10-sign-out-asks");
  const stay = question("Sign out without sending?").getByRole("button", { name: "Stay here" });
  await expect(computer.getByRole("menu")).toHaveCount(0);
  await expect(stay).toBeFocused();
  await stay.click();
  await expect(computer.getByRole("alertdialog")).toHaveCount(0);
  await signOut(computer);
  await question("Sign out without sending?").getByRole("button", { name: "Sign out" }).click();
  await question("Stop the upload?").getByRole("button", { name: "Stay signed in" }).click();
  await expect(computer).toHaveURL(/\/pool\/settings$/);

  // With nothing to lose, it signs out at once.
  await computer.getByRole("link", { name: "Inbox" }).filter({ visible: true }).click();
  await computer
    .getByRole("main")
    .getByRole("link", { name: /Mara Voss/ })
    .click();
  await expect(computer.getByLabel("Message to Mara Voss")).toHaveValue("Not yet, but");
  await computer.getByLabel("Message to Mara Voss").fill("");
  await signOut(computer);
  await question("Stop the upload?").getByRole("button", { name: "Stop and sign out" }).click();
  await expect(computer).toHaveURL(/\/sign-in$/);
});
