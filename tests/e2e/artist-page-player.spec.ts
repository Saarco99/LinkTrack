import { eq } from "drizzle-orm";
import { expect, test, type Page } from "@playwright/test";
import { artistPageDay, poolListen } from "@/server/db/schema";
import { createArtistPage, withDatabase, type NewArtistPage } from "./support/artist-page";
import { queryMail } from "./support/mail-database";
import { signInAs } from "./support/member";
import { putInFeed, type PoolTrackOptions } from "./support/pool-feed";
import { unreadableText } from "./support/readable";
import { fitsSmallPhone, PHONE, shoot } from "./support/screens";

// The part "Listen" of an artist page (ADR-0010, section 11), on the second
// instance, where the pool is open and an admin has artist pages. What may be
// heard is in src/server/services/artist-page-sound.int.test.ts.

const LISTEN = { kind: "listen", title: "Listen" } as const;
const createPlayer = (page: NewArtistPage = {}) =>
  createArtistPage({ secondInstance: true, admin: true, parts: [LISTEN], ...page });

async function addTrack(
  workspaceId: string,
  options: PoolTrackOptions,
  status: "released" | "unreleased" = "released",
) {
  const added = await putInFeed(workspaceId, { clipFile: true, ...options });
  await queryMail("update track set status = $2 where id = $1", [added.trackId, status]);
  return added;
}
const playsOf = (workspaceId: string) =>
  withDatabase(async (db) => {
    const days = await db
      .select()
      .from(artistPageDay)
      .where(eq(artistPageDay.workspaceId, workspaceId));
    return days.reduce((sum, { plays }) => sum + plays, 0);
  }, true);
const play = (page: Page, title: string) => page.getByRole("button", { name: `Play ${title}` });
const pause = (page: Page, title: string) => page.getByRole("button", { name: `Pause ${title}` });

test.beforeEach(({ page }) => page.setViewportSize(PHONE));

test("a visitor hears the shorts of what is out, one at a time, and that is a play", async ({
  page,
}) => {
  const artist = await createPlayer();
  const { workspaceId, path } = artist;
  await addTrack(workspaceId, { title: "Night Drive", hoursAgo: 2 });
  const slowTide = await addTrack(workspaceId, { title: "Slow Tide", hoursAgo: 1 });
  await addTrack(workspaceId, { title: "Secret Weapon", hoursAgo: 3 }, "unreleased");
  const sounds: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/sound/")) sounds.push(request.url());
  });
  const problems: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });

  await page.goto(path);
  await expect(page.getByRole("button", { name: /^Play / })).toHaveText([
    /Slow Tide.*0:45/s,
    /Night Drive.*0:45/s,
  ]);
  expect(await page.content()).not.toContain("Secret Weapon");
  await expect(page.getByText("Visits and plays are counted")).toBeVisible();
  // Nothing loads before a press.
  expect(sounds).toEqual([]);

  // With the keyboard, which stays on the button.
  await play(page, "Slow Tide").focus();
  await page.keyboard.press("Enter");
  await expect(pause(page, "Slow Tide")).toBeFocused();
  expect(sounds.every((url) => url.includes(slowTide.entryId))).toBe(true);
  await play(page, "Night Drive").click();
  await expect(pause(page, "Night Drive")).toBeVisible();
  await expect(play(page, "Slow Tide")).toBeVisible();

  const counted = page.waitForResponse((response) => response.url().includes("/heard/"));
  expect(await playsOf(workspaceId)).toBe(0);
  expect((await counted).status()).toBe(204);
  expect(await playsOf(workspaceId)).toBe(1);
  await pause(page, "Night Drive").click();
  await expect(play(page, "Night Drive")).toBeVisible();
  expect(problems).toEqual([]);
  expect(await page.context().cookies()).toEqual([]);

  // Nothing of it is in the pool's own numbers.
  const listens = await withDatabase(
    (db) => db.select().from(poolListen).where(eq(poolListen.workspaceId, workspaceId)),
    true,
  );
  expect(listens).toEqual([]);

  await signInAs(page, artist.userId, { secondInstance: true });
  await page.goto("/settings/artist-page");
  const status = page.getByRole("region", { name: "Your page is on" });
  await expect(status.getByRole("heading", { name: "Plays" })).toBeVisible();
  await expect(status.getByRole("definition")).toHaveText(["1", "1", "1", "1"]);
});

test("a track that left says so when somebody presses it, and is gone at the next look", async ({
  page,
}) => {
  const { workspaceId, path } = await createPlayer();
  const { entryId } = await addTrack(workspaceId, { title: "Night Drive" });
  await page.goto(path);
  await queryMail("update pool_entry set closed_at = now() where id = $1", [entryId]);
  await play(page, "Night Drive").click();
  await expect(page.getByText("That did not play.")).toBeVisible();
  await expect(play(page, "Night Drive")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Nova Lights" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Listen" })).toHaveCount(0);
  expect(await playsOf(workspaceId)).toBe(0);
});

for (const look of ["classic", "headliner"] as const) {
  test(`the player fits every screen in the look "${look}"`, async ({ page }) => {
    const { workspaceId, path } = await createPlayer({
      look,
      bio: "Melodic house and late trains.",
      parts: [
        { kind: "link", title: "Shirts and records", url: "https://shop.example.com" },
        LISTEN,
        { kind: "booking", title: "Book me", email: "bookings@example.com" },
      ],
    });
    await addTrack(workspaceId, { title: "Night Drive", version: "Extended Mix", hoursAgo: 1 });
    await addTrack(workspaceId, {
      title: "The very long name of a song that somebody wrote on a train at night",
      hoursAgo: 2,
    });
    await page.goto(path);
    await play(page, "Night Drive (Extended Mix)").click();
    await expect(pause(page, "Night Drive (Extended Mix)")).toBeVisible();
    await shoot(page, `artist-page-player-${look}`);
    await fitsSmallPhone(page, `artist-page-player-${look}`);
    expect(await unreadableText(page)).toEqual([]);
  });
}

test("without JavaScript the player is not there, and the rest of the page is", async ({
  browser,
  baseURL,
}) => {
  const { workspaceId, path } = await createPlayer({
    parts: [LISTEN, { kind: "text", title: null, note: "Hello" }],
  });
  await addTrack(workspaceId, { title: "Night Drive" });
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
  const page = await context.newPage();
  await page.goto(path);
  await expect(page.getByText("Hello")).toBeVisible();
  await expect(page.getByText("Night Drive")).toBeHidden();
  await context.close();
});

test("the artist adds the player, and reads which tracks it plays and why others are missing", async ({
  page,
}) => {
  const artist = await createPlayer({ parts: [] });
  const { workspaceId, path } = artist;
  await signInAs(page, artist.userId, { secondInstance: true });
  const add = page.getByRole("button", { name: "Add to your page" });
  const choice = page.getByRole("button", { name: /^Listen/ });

  // Nothing to hear yet.
  await page.goto("/settings/artist-page");
  await add.click();
  await choice.click();
  await expect(page.getByLabel("Heading")).toHaveValue("Listen");
  await expect(page.getByText("No track of yours is both out and in the track pool")).toBeVisible();
  await expect(page.getByText("Nothing to hear yet, so not on your page")).toBeVisible();
  // One is enough.
  await add.click();
  await expect(page.getByRole("button", { name: /^Link/ })).toBeVisible();
  await expect(
    page.getByRole("group", { name: "Add to your page" }).getByText("Listen", { exact: true }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: /^Saved\./ })).toBeVisible();

  await addTrack(workspaceId, { title: "Night Drive" });
  await addTrack(workspaceId, { title: "Secret Weapon" }, "unreleased");
  await addTrack(workspaceId, { title: "Glasshouse", artist: "Avery Bloom" });
  await page.reload();
  await page.locator("[data-part] [data-focus^='open:']").click();
  for (const words of [
    "Visitors hear now",
    "Not out, so nobody hears them here",
    "Under another artist name, so not on this page",
  ]) {
    await expect(page.getByText(words)).toBeVisible();
  }
  await shoot(page, "artist-page-player-editor");
  await fitsSmallPhone(page, "artist-page-player-editor");

  await page.goto(path);
  await expect(page.getByRole("button", { name: /^Play / })).toHaveCount(1);
});
