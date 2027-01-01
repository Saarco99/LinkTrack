import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { becomeListener, endFirstDay } from "./support/listener";
import { queryMail } from "./support/mail-database";
import { signInAsNewMember } from "./support/member";
import { expectSound, inFeed, openFeed, putInFeed, watchSound } from "./support/pool-feed";

// Runs against the second instance (playwright.config.ts), where the pool is
// open. A press without a connection is undone and says so, and the sound goes
// on. no-connection.spec.ts does the same for the rest. Fictional people only.

/** Set to a folder to keep pictures of the screens. */
const SHOTS = process.env.OFFLINE_SCREENSHOTS;
const SIZES = [
  { width: 320, height: 640 },
  { width: 390, height: 844 },
  { width: 1280, height: 900 },
];
const FAILED = "That did not work. Try again.";

let page: Page;
let workspaceId: string;
let listenerId: string;
let nightDrive: string;

test.beforeAll(async ({ browser }) => {
  await queryMail("delete from pool_entry");
  const artist = await browser.newPage();
  ({ workspaceId } = await signInAsNewMember(artist, {
    ownWorkspace: true,
    secondInstance: true,
    emailVerified: true,
  }));
  await artist.close();
  await queryMail("insert into artist_profile (workspace_id, display_name) values ($1, $2)", [
    workspaceId,
    "Nova Lights",
  ]);
  ({ entryId: nightDrive } = await putInFeed(workspaceId, {
    title: "Night Drive",
    artist: "Avery Bloom",
    genres: ["techno"],
    seconds: 90,
    clipStart: 10,
  }));
  page = await browser.newPage({
    viewport: SIZES[1]!,
    hasTouch: true,
    isMobile: true,
  });
  await watchSound(page);
  listenerId = await becomeListener(page, "Mara Voss");
  await endFirstDay(listenerId, { promised: true });
});
test.beforeEach(() => openFeed(page));
test.afterEach(() => page.context().setOffline(false));
test.afterAll(async () => {
  await queryMail("delete from pool_entry where workspace_id = $1", [workspaceId]);
  await page.close();
});

async function shots(name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${SHOTS}/${name}-${size.width}.png` });
  }
  await page.setViewportSize(SIZES[1]!);
}

const reactions = async () =>
  queryMail<{ liked: boolean; wouldPlay: boolean }>(
    `select liked_at is not null as liked, would_play_at is not null as "wouldPlay"
       from pool_reaction where user_id = $1`,
    [listenerId],
  );

test("Like, “I'd play it” and a double tap are undone and say so, and the sound goes on", async () => {
  const track = inFeed(page, "Night Drive");
  await track.getByText("Tap to listen").click();
  await expectSound(page, nightDrive);
  const like = track.getByRole("button", { name: /Like$/ });
  const wouldPlay = track.getByRole("button", { name: /I'd play it$/ });

  await page.context().setOffline(true);
  await like.click();
  await expect(track.getByText(FAILED)).toBeVisible();
  await expect(like).toHaveAttribute("aria-pressed", "false");
  await expectSound(page, nightDrive);
  await shots("pool-like");

  await wouldPlay.click();
  await expect(wouldPlay).toHaveAttribute("aria-pressed", "false");
  await track.locator("[class*=cover]").first().dblclick();
  await expect(like).toHaveAttribute("aria-pressed", "false");
  await expect(track.getByText(FAILED)).toBeVisible();
  expect(await reactions()).toEqual([]);

  // The next press counts, and nothing of before comes after it.
  await page.context().setOffline(false);
  await like.click();
  await expect(like).toHaveAttribute("aria-pressed", "true");
  await expect(track.getByText(FAILED)).toHaveCount(0);
  await expect(wouldPlay).toHaveAttribute("aria-pressed", "false");
  expect(await reactions()).toEqual([{ liked: true, wouldPlay: false }]);
});

test("the sound comes back with the connection, and the word about the press stays", async () => {
  const titles = ["Glasshouse", "Low Tide"];
  let lowTide = "";
  for (const [index, title] of titles.entries()) {
    const { entryId } = await putInFeed(workspaceId, {
      title,
      artist: "Avery Bloom",
      hoursAgo: index + 2,
      seconds: 90,
    });
    lowTide = entryId;
  }
  await openFeed(page);
  await inFeed(page, "Night Drive").getByText("Tap to listen").click();
  await expectSound(page, nightDrive);
  await page.context().setOffline(true);
  for (const title of titles) {
    await page.keyboard.press("ArrowDown");
    await expect(inFeed(page, title)).toBeVisible();
    await page.waitForTimeout(300);
  }
  const track = inFeed(page, "Low Tide");
  const like = track.getByRole("button", { name: /Like$/ });
  const noSound = track.getByText("This track did not load. Press Play to try again.");
  await expect(noSound).toBeVisible();
  await like.click();
  await expect(track.getByText(FAILED)).toBeVisible();

  await page.context().setOffline(false);
  await expectSound(page, lowTide);
  await expect(track.getByText(FAILED)).toBeVisible();
  await expect(like).toHaveAttribute("aria-pressed", "false");
  await like.click();
  await expect(like).toHaveAttribute("aria-pressed", "true");
  await expect(track.getByText(FAILED)).toHaveCount(0);
  await expect(noSound).toHaveCount(0);
  await expectSound(page, lowTide);
});

test("a report keeps its words until it is sent", async () => {
  await inFeed(page, "Night Drive").getByRole("button", { name: /^More/ }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("button", { name: /^Report/ }).click();
  const reason = sheet.getByLabel("What is wrong?");
  const words = sheet.getByLabel("Tell us more");
  await reason.selectOption("other");
  await words.fill("The title is not the right one.");
  await page.context().setOffline(true);
  await sheet.getByRole("button", { name: "Send report" }).click();
  await expect(sheet.getByRole("alert").filter({ hasText: FAILED })).toBeVisible();
  await expect(reason).toHaveValue("other");
  await expect(words).toHaveValue("The title is not the right one.");
  await shots("pool-report");

  await page.context().setOffline(false);
  await sheet.getByRole("button", { name: "Send report" }).click();
  await expect(sheet.getByText("Thank you, your report arrived.")).toBeVisible();
});

test("the listener settings keep what was changed", async () => {
  await page.goto("/pool/settings");
  const name = page.getByLabel("Name artists see");
  await name.fill("Mara V.");
  const role = page.getByLabel("I am a");
  await role.selectOption({ label: "DJ" });
  const house = page.getByRole("checkbox", { name: "Deep house" });
  await house.check();
  const save = page.getByRole("button", { name: "Save", exact: true });
  await page.context().setOffline(true);
  await save.click();
  await expect(
    page.getByRole("alert").filter({ hasText: "LinkTrack did not answer." }),
  ).toBeVisible();
  await expect(name).toHaveValue("Mara V.");
  await expect(role.locator("option:checked")).toHaveText("DJ");
  await expect(house).toBeChecked();
  await shots("pool-settings");

  await page.context().setOffline(false);
  await save.click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(house).toBeChecked();
});

test("a feed that fails keeps the pool's bars, and comes back", async () => {
  // The genres of the track fail as soon as a press draws it again.
  await page.evaluate(() => {
    const { map } = Array.prototype;
    Object.assign(window, { mendList: () => (Array.prototype.map = map) });
    Array.prototype.map = function (this: unknown[], ...rest: Parameters<typeof map>) {
      if (this.includes("techno")) throw new Error("not drawn");
      return map.apply(this, rest);
    } as typeof map;
  });
  await page.context().setOffline(true);
  await inFeed(page, "Night Drive").getByRole("button", { name: /Like$/ }).click();
  await expect(page.getByRole("heading", { name: "Something went wrong" })).toBeVisible();
  await page.evaluate("mendList()");
  await page.context().setOffline(false);
  await expect(page.getByRole("navigation", { name: "Pool", exact: true })).toBeVisible();
  await shots("pool-error");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(inFeed(page, "Night Drive")).toBeVisible();
});
