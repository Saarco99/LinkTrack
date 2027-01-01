import { expect, test, type Page } from "@playwright/test";
import { becomeListener } from "./support/listener";
import { setInFront } from "./support/looks";
import { queryMail } from "./support/mail-database";
import { signInAsNewMember } from "./support/member";
import { openFeed, inFeed, putInFeed, watchSound } from "./support/pool-feed";

// Runs against the second instance (playwright.config.ts), where the pool is
// open. Two people with their pages open: what one does, the other sees
// without loading anything. In order. Fictional people only.
test.describe.configure({ mode: "serial" });

const PHONE = { width: 390, height: 844 };
const TRACK = "Paper Lanterns";
/** An open page asks every 15 seconds. */
const ARRIVES = { timeout: 25_000 };

let artist: Page;
let listener: Page;
let listenerId: string;
let workspaceId: string;
let entryId: string;
let loads = 0;

const inboxLink = (page: Page) =>
  page.getByRole("navigation", { name: "Pool", exact: true }).getByRole("link", { name: /^Inbox/ });
const list = () => listener.getByRole("list", { name: "Notifications" }).getByRole("listitem");
const said = () => listener.getByRole("status").filter({ hasText: /new notification/ });
/** As the hourly job leaves one; `number` tells them apart. */
const notify = (number: number, minutesAgo = 0, read = false) =>
  queryMail(
    `insert into pool_notification (user_id, kind, workspace_id, entry_id, number, created_at, read_at)
     values ($1, 'liked_ends', $2, $3, $4, now() - make_interval(mins => $5), case when $6 then now() end)`,
    [listenerId, workspaceId, entryId, number, minutesAgo, read],
  );

test.beforeAll(async ({ browser }) => {
  await queryMail("delete from pool_entry");
  artist = await browser.newPage({ viewport: PHONE });
  ({ workspaceId } = await signInAsNewMember(artist, {
    ownWorkspace: true,
    secondInstance: true,
    emailVerified: true,
  }));
  await queryMail("insert into artist_profile (workspace_id, display_name) values ($1, $2)", [
    workspaceId,
    "Avery Bloom",
  ]);
  ({ entryId } = await putInFeed(workspaceId, { title: TRACK, artist: "Avery Bloom" }));
  listener = await browser.newPage({ viewport: PHONE });
  await watchSound(listener);
  listenerId = await becomeListener(listener, "Mara Voss");
});
test.afterAll(async () => {
  // Another spec begins with an empty pool.
  await queryMail("delete from pool_entry where workspace_id = $1", [workspaceId]);
  await Promise.all([artist.close(), listener.close()]);
});

test("a question reaches the artist's number, and the answer the listener's open list", async () => {
  test.setTimeout(120_000);
  await artist.goto("/pool/inbox?show=notifications");
  await expect(inboxLink(artist)).toHaveAccessibleName("Inbox");

  await openFeed(listener);
  await inFeed(listener, TRACK)
    .getByRole("button", { name: `More for ${TRACK}` })
    .click();
  const more = listener.getByRole("dialog");
  await more.getByRole("button", { name: /^Ask for a download/ }).click();
  await more.getByRole("button", { name: "Send the question" }).click();
  await expect(more.getByText(/^You asked for a download\./)).toBeVisible();
  await listener.goto("/pool/inbox?show=notifications");
  await expect(listener.getByText(/^Nothing new\./)).toBeVisible();
  listener.on("load", () => (loads += 1));
  await expect(inboxLink(artist)).toHaveAccessibleName(/1 new/, ARRIVES);

  await artist.goto("/pool/inbox");
  await artist.getByRole("link", { name: /Mara Voss/ }).click();
  await artist.getByRole("button", { name: `Allow the download of ${TRACK}` }).click();
  await expect(list()).toHaveCount(1, ARRIVES);
  await expect(list()).toContainText(TRACK);
  await expect(said()).toHaveText("1 new notification");
  // The open list is read, so the number goes again.
  await expect(inboxLink(listener)).toHaveAccessibleName("Inbox");
  expect(loads).toBe(0);
});

test("nothing moves under somebody who reads further down", async () => {
  test.setTimeout(120_000);
  for (let number = 1; number <= 18; number += 1) await notify(number, number, true);
  await listener.reload();
  loads = 0;
  await expect(list()).toHaveCount(19);
  const tenth = list().nth(10);
  await tenth.evaluate((row) => row.scrollIntoView({ block: "start" }));
  const place = async () => (await tenth.boundingBox())?.y;
  const before = await place();

  await notify(100);
  await expect(said()).toHaveText("1 new notification", ARRIVES);
  await expect(inboxLink(listener)).toHaveAccessibleName(/1 new/);
  await listener.waitForTimeout(1500);
  await expect(list()).toHaveCount(19);
  expect(await place()).toBe(before);

  // At the top again it is there, and read.
  await listener.evaluate(() => window.scrollTo(0, 0));
  await expect(list()).toHaveCount(20);
  await expect(inboxLink(listener)).toHaveAccessibleName("Inbox");
  await expect(said()).toHaveCount(1);
  expect(loads).toBe(0);
});

test("a page that nobody looks at asks nothing, and a lost connection says nothing", async () => {
  test.setTimeout(120_000);
  let questions = 0;
  listener.on("request", (request) => {
    if (request.url().endsWith("/pool/inbox/count")) questions += 1;
  });
  await setInFront(listener, false);
  questions = 0;
  await notify(101);
  await listener.waitForTimeout(17_000);
  expect(questions).toBe(0);
  await setInFront(listener, true);
  // The list has room for 20: the newest stands first.
  await expect(list().first()).toContainText("New:", { timeout: 5_000 });

  await listener.context().setOffline(true);
  await notify(102);
  await listener.waitForTimeout(17_000);
  await expect(list()).toHaveCount(20);
  await expect(listener.getByRole("alert").filter({ hasText: /./ })).toHaveCount(0);
  await listener.context().setOffline(false);
  await expect(inboxLink(listener)).toHaveAccessibleName("Inbox", ARRIVES);
  await expect(said()).toHaveCount(1, ARRIVES);
  expect(loads).toBe(0);
});
