import { expect, test, type Page } from "@playwright/test";
import { becomeListener } from "./support/listener";
import { queryMail } from "./support/mail-database";
import { signInAsNewMember } from "./support/member";
import { inFeed, openFeed, putInFeed } from "./support/pool-feed";
import { fitsSmallPhone, PHONE, shoot } from "./support/screens";

// Runs against the second instance (playwright.config.ts), where the pool is
// open. A listener keeps tracks and finds them again (#366). Fictional people only.
test.describe.configure({ mode: "serial" });

const COVER = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600">
  <rect width="600" height="600" fill="#24124a"/><circle cx="300" cy="270" r="140" fill="#ffb14d"/>
  <path d="M0 400h600v200H0z" fill="#170a30"/></svg>`;

let listener: Page;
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
    bpm: 124,
    musicalKey: "A minor",
    artwork: true,
  }));
  const { entryId: glasshouse } = await putInFeed(workspaceId, {
    title: "Glasshouse",
    artist: "Mira Sol",
    bpm: 121,
    musicalKey: "5A",
    hoursAgo: 2,
  });
  const { entryId: lowTide } = await putInFeed(workspaceId, { title: "Low Tide", hoursAgo: 3 });
  listener = await browser.newPage({ viewport: PHONE });
  await listener.route("**/pool/tracks/*/artwork", (route) =>
    route.fulfill({ contentType: "image/svg+xml", body: COVER }),
  );
  listenerId = await becomeListener(listener, "Mara Voss");
  await queryMail(
    `insert into pool_reaction (entry_id, workspace_id, user_id, liked_at)
     values ($1, $2, $3, now() - interval '1 day')`,
    [glasshouse, workspaceId, listenerId],
  );
  await queryMail(
    `insert into pool_listen (entry_id, workspace_id, user_id, day, played, depth)
     values ($1, $2, $3, current_date - 2, true, 75)`,
    [lowTide, workspaceId, listenerId],
  );
});
test.afterEach(() => listener.context().setOffline(false));
test.afterAll(async () => {
  await queryMail("delete from pool_entry where workspace_id = $1", [workspaceId]);
  await listener.close();
});

const rows = () =>
  listener
    .getByRole("main")
    .getByRole("listitem")
    .filter({ has: listener.getByRole("heading") });
const titles = () => rows().getByRole("heading").allTextContents();
const openMore = async () => {
  await inFeed(listener, "Night Drive")
    .getByRole("button", { name: "More for Night Drive" })
    .click();
  return listener.getByRole("dialog", { name: "Night Drive" });
};
const isKept = async () =>
  (await queryMail("select 1 from pool_keep where user_id = $1", [listenerId])).length > 0;

test("Keep saves a track for the listener alone, and says so", async () => {
  await openFeed(listener);
  const more = await openMore();
  const keep = more.getByRole("button", { name: "Keep", exact: true });
  await expect(keep).toHaveAttribute("aria-pressed", "false");
  await expect(more.getByText("for you alone. The artist is not told.")).toBeVisible();
  await shoot(listener, "keep-before");

  // Without a connection it is not saved, and the window says it.
  await listener.context().setOffline(true);
  await keep.click();
  await expect(more.getByText("That did not work. Try again.")).toBeVisible();
  await expect(keep).toHaveAttribute("aria-pressed", "false");
  await listener.context().setOffline(false);

  await keep.press("Enter");
  await expect(keep).toHaveAttribute("aria-pressed", "true");
  await expect(more.getByText("It is in My tracks")).toBeVisible();
  await expect(keep).toBeFocused();
  await fitsSmallPhone(listener, "keep");
  await shoot(listener, "keep-after");
  // Neither a like, nor "I'd play it".
  expect(
    await queryMail("select 1 from pool_reaction where user_id = $1 and entry_id = $2", [
      listenerId,
      nightDrive,
    ]),
  ).toEqual([]);

  await listener.reload();
  await expect(
    (await openMore()).getByRole("button", { name: "Keep", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await listener.keyboard.press("Escape");
});

test("My tracks shows the cover, the tempo and the key, and a press opens the track", async () => {
  await listener.goto("/pool/mine");
  await expect(rows()).toHaveCount(3);
  expect(await titles()).toEqual(["Night Drive", "Glasshouse", "Low Tide"]);
  const night = rows().first();
  await expect(night).toContainText("124 BPM");
  await expect(night).toContainText("A minor");
  await expect(night).toContainText("Kept");
  const cover = night.locator("img");
  await expect
    .poll(() => cover.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBe(600);
  await expect(rows().last()).toContainText("heard 75% or more");
  await fitsSmallPhone(listener, "mine");
  await shoot(listener, "mine");

  // The cover is a part of the link.
  const box = (await cover.boundingBox())!;
  await listener.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(listener).toHaveURL(new RegExp(`/pool\\?track=${nightDrive}`));
  await expect(inFeed(listener, "Night Drive").getByRole("heading")).toBeVisible();
});

test("the lists, the search and the order are in the address", async () => {
  await listener.goto("/pool/mine");
  const lists = listener.getByRole("navigation", { name: "Which tracks" });
  await lists.getByRole("link", { name: "Liked" }).click();
  await expect(listener).toHaveURL(/show=liked/);
  await expect(rows()).toHaveCount(1);
  expect(await titles()).toEqual(["Glasshouse"]);
  await lists.getByRole("link", { name: "Kept" }).click();
  await expect(rows().getByRole("heading")).toHaveText(["Night Drive"]);
  await lists.getByRole("link", { name: "All" }).click();
  await expect(rows()).toHaveCount(3);

  await listener.getByLabel("Sort by").selectOption({ label: "Tempo, slow to fast" });
  await listener.getByRole("button", { name: "Show", exact: true }).click();
  await expect(listener).toHaveURL(/sort=tempo/);
  // What has no tempo comes last.
  await expect(rows().getByRole("heading")).toHaveText(["Glasshouse", "Night Drive", "Low Tide"]);

  const search = listener.getByLabel("Find a track");
  await search.fill("C minor");
  await search.press("Enter");
  // The artist wrote 5A, which is the same key.
  await expect(listener.getByText('1 track fits "C minor".')).toBeVisible();
  expect(await titles()).toEqual(["Glasshouse"]);
  await expect(listener).toHaveURL(/sort=tempo/);
  await listener.reload();
  await expect(search).toHaveValue("C minor");
  await expect(rows().getByRole("heading")).toHaveText(["Glasshouse"]);
  await shoot(listener, "mine-search");

  await search.fill("nothing like this");
  await search.press("Enter");
  await expect(listener.getByText('No track here fits "nothing like this".')).toBeVisible();
  await listener.getByRole("link", { name: "Show all" }).click();
  await expect(search).toHaveValue("");
  await expect(rows()).toHaveCount(3);
  await expect(listener.getByLabel("Sort by")).toHaveValue("tempo");
});

test("a track that left shows its title and the artist's name only", async () => {
  await queryMail("update pool_entry set closed_at = now() where id = $1", [nightDrive]);
  await listener.goto("/pool/mine?show=kept");
  const night = rows().first();
  await expect(night).toContainText("Night Drive");
  await expect(night).toContainText("Nova Lights");
  await expect(night).toContainText("Its time in the pool is over.");
  for (const hidden of ["124", "A minor", "Avery Bloom"])
    await expect(night).not.toContainText(hidden);
  await expect(night.locator("img")).toHaveCount(0);
  await expect(night.getByRole("link")).toHaveCount(0);
  await fitsSmallPhone(listener, "mine-left");
  await shoot(listener, "mine-left");
  await listener.goto("/pool/mine?q=124");
  await expect(listener.getByText('No track here fits "124".')).toBeVisible();

  // It cannot be kept again, so the button has to be held.
  await listener.goto("/pool/mine?show=kept");
  const stop = night.getByRole("button", { name: "Stop keeping Night Drive" });
  await stop.click();
  expect(await isKept()).toBe(true);
  await stop.click({ delay: 1200 });
  await expect(listener.getByText("Not kept any more: Night Drive")).toBeVisible();
  await expect(listener.getByRole("heading", { name: "Tracks you keep" })).toBeFocused();
  await expect(listener.getByText('press "Keep"')).toBeVisible();
  expect(await isKept()).toBe(false);
});

test("200 tracks come in pages, and quickly", async () => {
  await queryMail(
    `with made as (
       insert into track (workspace_id, title, artist_display, bpm, musical_key, artwork_url)
       select $1, 'Track ' || n, 'Artist ' || n % 20, 90 + n % 90,
         (array['8A', 'C major', 'F#m', 'Db'])[1 + n % 4], 'https://example.com/cover.png'
       from generate_series(1, 200) n
       returning id, workspace_id, title
     ), files as (
       insert into track_audio (workspace_id, track_id, storage_key, original_name, content_type, size_bytes)
       select workspace_id, id, 'none/' || id || '.mp3', 'a.mp3', 'audio/mpeg', 100 from made
     ), stays as (
       insert into pool_entry (workspace_id, track_id, title, genres, ends_at)
       select workspace_id, id, title, '{techno}', now() + interval '2 days' from made
       returning id, workspace_id
     )
     insert into pool_reaction (entry_id, workspace_id, user_id, liked_at)
     select id, workspace_id, $2, now() from stays`,
    [workspaceId, listenerId],
  );
  const began = Date.now();
  await listener.goto("/pool/mine?show=liked&sort=title");
  await expect(rows()).toHaveCount(50);
  const took = Date.now() - began;
  test.info().annotations.push({ type: "200 tracks", description: `${took} ms` });
  expect(took).toBeLessThan(5000);
  await expect(listener.getByText("1–50 of 201")).toBeVisible();
  await shoot(listener, "mine-200");
  await listener.getByRole("link", { name: "Next" }).click();
  await expect(listener).toHaveURL(/show=liked&sort=title&page=2/);
  await expect(listener.getByText("51–100 of 201")).toBeVisible();
  // A new search begins at the first page.
  await listener.getByLabel("Find a track").fill("artist 7");
  await listener.getByLabel("Find a track").press("Enter");
  await expect(listener).not.toHaveURL(/page=/);
});
