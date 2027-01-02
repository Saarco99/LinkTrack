import { readFile } from "node:fs/promises";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { becomeListener } from "./support/listener";
import { queryMail } from "./support/mail-database";
import { signInAsNewMember } from "./support/member";
import { storeTrack } from "./support/pool-feed";
import { COMPUTER, fitsSmallPhone, PHONE, shoot } from "./support/screens";

// Runs against the second instance (playwright.config.ts), where private pools
// are open. What is heard in one (ADR-0012), one story, in order.
// Fictional people and example.com addresses.
test.describe.configure({ mode: "serial" });

let artist: Page;
let listener: Page;
let workspaceId: string;
let pool: string;
let nightDrive: string;
/** The address of its sound, as the listener's player asked for it. */
let sound: string;

async function newPerson(browser: Browser, address: string): Promise<Page> {
  const context = await browser.newContext({
    viewport: PHONE,
    // Its own address: the sign-ins of other specs count towards the same limit.
    extraHTTPHeaders: { "X-Forwarded-For": address },
  });
  return context.newPage();
}

test.beforeAll(async ({ browser }) => {
  artist = await newPerson(browser, "203.0.113.91");
  listener = await newPerson(browser, "203.0.113.92");
  const nova = await signInAsNewMember(artist, {
    ownWorkspace: true,
    secondInstance: true,
    emailVerified: true,
    name: "Nova Lights",
  });
  workspaceId = nova.workspaceId;
  const maraId = await becomeListener(listener, "Mara Voss");
  await queryMail(
    "insert into workspace_plan_grant (workspace_id, plan, note) values ($1, 'pro', 'Test')",
    [workspaceId],
  );
  await queryMail(
    "insert into listener_profile (user_id, public_name, role) values ($1, 'Nova Lights', 'producer')",
    [nova.userId],
  );
  // A chat goes by this name, so a track under another one has no "Message".
  await queryMail(
    "insert into artist_profile (workspace_id, display_name) values ($1, 'Nova Lights')",
    [workspaceId],
  );
  // private-pools.spec.ts makes one and invites with the forms.
  const [made] = await queryMail<{ id: string }>(
    "insert into private_pool (workspace_id, maker_id, name) values ($1, $2, 'Night Crew') returning id",
    [workspaceId, nova.userId],
  );
  await queryMail(
    `insert into private_pool_member (pool_id, workspace_id, user_id)
     select $1, $2, unnest($3::uuid[])`,
    [made!.id, workspaceId, [nova.userId, maraId]],
  );
  pool = `/pool/private/${made!.id}`;
  ({ trackId: nightDrive } = await storeTrack(workspaceId, {
    title: "Night Drive",
    version: "Dub",
    artist: "Nova Lights",
    bpm: 124,
    musicalKey: "Am",
    seconds: 40,
  }));
  await storeTrack(workspaceId, { title: "Short Goodbye", artist: "Nova Lights", seconds: 3 });
  await queryMail("insert into track (workspace_id, title) values ($1, 'Only an idea')", [
    workspaceId,
  ]);
});
test.afterAll(async () => {
  for (const page of [artist, listener]) await page.context().close();
});

const main = (page: Page) => page.getByRole("main");
const row = (page: Page, title: string) =>
  page
    .getByRole("list", { name: "Tracks in this pool" })
    .getByRole("listitem")
    .filter({ has: page.getByRole("heading", { name: title }) });
const playing = (page: Page) => page.getByRole("region", { name: "Playing" });
/** Seconds into the sound, or null while it stands still. */
const soundAt = (page: Page) =>
  page
    .locator("audio")
    .evaluateAll((all) =>
      (all as HTMLAudioElement[]).filter((audio) => !audio.paused).map((a) => a.currentTime),
    )
    .then(([at]) => at ?? null);

async function hold(page: Page, name: string) {
  const button = main(page).getByRole("button", { name, exact: true });
  await button.focus();
  await page.keyboard.down("Enter");
  await page.waitForTimeout(1_200);
  await page.keyboard.up("Enter");
}

async function addTrack(name: string) {
  await artist.getByLabel("Which track?").selectOption({ label: name });
  await artist.getByLabel("I own the rights to this track").check();
  await artist.getByRole("button", { name: "Add to the pool" }).click();
  await expect(artist).toHaveURL(new RegExp(`${pool}\\?added=[0-9a-f-]{36}$`));
  await expect(artist.getByText("It is in. Everybody in this pool can hear it now.")).toBeVisible();
}

test("an artist puts a track of their own in the pool", async () => {
  await artist.goto(pool);
  await expect(artist.getByText("No tracks in here yet.")).toBeVisible();
  await artist.getByRole("link", { name: "Add a track" }).click();
  await expect(artist.getByRole("heading", { name: "Add a track" })).toBeVisible();
  await artist.getByText("1 track cannot go in yet").click();
  await expect(artist.getByRole("link", { name: "Only an idea" })).toBeVisible();
  await expect(artist.getByText("Upload its audio file first.")).toBeVisible();

  // Nothing is chosen for them, and the statement is theirs to give.
  await artist.getByRole("button", { name: "Add to the pool" }).click();
  await expect(artist.getByLabel("Which track?")).toBeFocused();
  await artist.getByLabel("Which track?").selectOption({ label: "Short Goodbye" });
  await artist.getByRole("button", { name: "Add to the pool" }).click();
  await expect(artist.getByLabel("I own the rights to this track")).toBeFocused();
  await expect(artist.getByText("This field is required.")).toBeVisible();
  await expect(artist.getByLabel("Which track?").locator("option:checked")).toHaveText(
    "Short Goodbye",
  );
  await shoot(artist, "private-add");
  await addTrack("Short Goodbye");

  // From the page of the other track, which then is the chosen one.
  await artist.goto(`/tracks/${nightDrive}#private-pools`);
  await artist.getByRole("link", { name: "Night Crew" }).click();
  await expect(artist.getByLabel("Which track?").locator("option:checked")).toHaveText(
    "Night Drive (Dub)",
  );
  await addTrack("Night Drive (Dub)");
  await expect(row(artist, "Night Drive")).toContainText("Nobody played it yet");
  await expect(row(artist, "Night Drive").getByRole("button", { name: /^Like/ })).toHaveCount(0);
});

test("somebody in the pool hears one track after the other, and likes one", async () => {
  await listener.goto(pool);
  await expect(listener.getByRole("link", { name: "Add a track" })).toHaveCount(0);
  await expect(listener.getByRole("button", { name: /^Take out/ })).toHaveCount(0);
  const first = row(listener, "Night Drive");
  await expect(first).toContainText("124 BPM · Am · 0:40");
  const asked = listener.waitForRequest(/\/audio\?v=/);
  await first.getByRole("button", { name: "Play Night Drive (Dub)" }).click();
  sound = (await asked).url();
  await expect(playing(listener)).toContainText("Night Drive (Dub)");
  await expect.poll(() => soundAt(listener)).toBeGreaterThan(0);

  const like = first.getByRole("button", { name: "Like Night Drive (Dub)" });
  await like.click();
  await expect(like).toHaveAttribute("aria-pressed", "true");
  await expect(first).toContainText("Liked by you");
  await fitsSmallPhone(listener, "private-tracks");
  await shoot(listener, "private-tracks");
  // The list came again meanwhile, and the music goes on. A play is more than 5 seconds.
  await expect.poll(() => soundAt(listener), { timeout: 15_000 }).toBeGreaterThan(6.5);

  // The end of it starts the next one by itself.
  await playing(listener).getByRole("slider").focus();
  await listener.keyboard.press("End");
  await expect(playing(listener)).toContainText("Short Goodbye");
  await expect(row(listener, "Short Goodbye")).toHaveAttribute("aria-current", "true");
  await expect.poll(() => soundAt(listener)).toBeGreaterThan(0);
  // And nothing comes after the last one.
  await expect.poll(() => soundAt(listener)).toBeNull();
  await expect(playing(listener)).toContainText("Short Goodbye");
});

test("they write to its artist while it plays, and the artist reads which track it is about", async () => {
  await listener.goto(pool);
  const first = row(listener, "Night Drive");
  await first.getByRole("button", { name: "Play Night Drive (Dub)" }).click();
  await expect.poll(() => soundAt(listener)).toBeGreaterThan(0);
  const write = first.getByRole("button", { name: "Message about Night Drive (Dub)" });
  await write.click();
  const chat = listener.getByRole("dialog", { name: "Nova Lights" });
  await chat.getByRole("textbox").fill("The break at the end!");
  await chat.getByRole("button", { name: "Send" }).click();
  await expect(chat.getByRole("list")).toContainText("The break at the end!");
  await expect(chat.getByRole("list")).toContainText("Night Drive");
  await shoot(listener, "private-chat");
  const before = (await soundAt(listener))!;
  await expect.poll(() => soundAt(listener)).toBeGreaterThan(before);
  await listener.keyboard.press("Escape");
  await expect(chat).toHaveCount(0);
  await expect(write).toBeFocused();

  await artist.goto("/pool/inbox");
  await artist.getByRole("link", { name: /Mara Voss/ }).click();
  await expect(artist.getByRole("main")).toContainText("The break at the end!");
  await expect(artist.getByRole("main")).toContainText("Night Drive");
  // Their own tracks have no such button.
  await artist.goto(pool);
  await expect(row(artist, "Night Drive")).toBeVisible();
  await expect(artist.getByRole("button", { name: /^Message about/ })).toHaveCount(0);
});

test("the artist reads who listened, and nobody else does", async () => {
  await listener.goto(pool);
  await expect(row(listener, "Night Drive")).not.toContainText("played it");
  await artist.goto(pool);
  await expect(row(artist, "Night Drive")).toContainText("Liked by Mara Voss");
  await shoot(artist, "private-own-tracks");
  await row(artist, "Night Drive")
    .getByRole("link", { name: "Yours. 1 person played it in private pools" })
    .click();
  await expect(artist).toHaveURL(new RegExp(`/tracks/${nightDrive}#private-pools$`));
  const part = artist.getByRole("region", { name: "Private pools" });
  await expect(part).toContainText("2 people · since");
  // They went to its last second, and that is not hearing it to the end.
  await expect(part.getByRole("listitem").filter({ hasText: "Mara Voss" })).toContainText(
    "heard the beginning · listened for 0:0",
  );
  await expect(artist.getByText("This track is in Night Crew.")).toBeVisible();
  await expect(artist.getByText("Archiving takes it out of its private pool.")).toBeVisible();
  await fitsSmallPhone(artist, "private-track-page");
  await shoot(artist, "private-track-page");
});

test("somebody downloads it once the artist opens that for the pool", async () => {
  const download = () =>
    row(listener, "Night Drive").getByRole("button", { name: "Download Night Drive (Dub)" });
  await listener.goto(pool);
  await expect(row(listener, "Night Drive")).toBeVisible();
  await expect(download()).toHaveCount(0);

  await artist.goto(`/tracks/${nightDrive}#private-pools`);
  const part = artist.getByRole("region", { name: "Private pools" });
  const choice = part.getByLabel("May people in Night Crew download it?");
  await expect(choice.locator("option:checked")).toHaveText("No, they can only listen");
  await choice.selectOption({ label: "Yes, as an MP3" });
  await part.getByRole("button", { name: "Save for Night Crew" }).click();
  await expect(part.getByText("Saved. It counts from now on.")).toBeVisible();
  await expect(choice.locator("option:checked")).toHaveText("Yes, as an MP3");
  // Said where a new file goes in, because they get that one too.
  await expect(
    artist.getByText("Where you allowed downloads, they can download it too."),
  ).toBeVisible();

  await listener.goto(pool);
  await download().click();
  const sheet = listener.getByRole("dialog", { name: "Download Night Drive (Dub)" });
  await expect(sheet.getByText(/your name \(Mara Voss\), your role, and when/)).toBeVisible();
  await shoot(listener, "private-download");
  const file = listener.waitForEvent("download");
  await sheet.getByRole("button", { name: "Download", exact: true }).click();
  const got = await file;
  expect(got.suggestedFilename()).toMatch(/\.mp3$/);
  expect((await readFile(await got.path())).length).toBeGreaterThan(1000);
  await expect(sheet.getByText("Starting the download.")).toBeFocused();
  await listener.keyboard.press("Escape");
  await expect(download()).toBeFocused();
  await fitsSmallPhone(listener, "private-download-row");

  // The artist reads who has it, and has no such button on their own track.
  await artist.reload();
  await expect(part.getByRole("heading", { name: "Who downloaded it" })).toBeVisible();
  await expect(part.getByRole("listitem").filter({ hasText: "Once, last" })).toContainText(
    "Mara Voss",
  );
  await fitsSmallPhone(artist, "private-track-downloads");
  await shoot(artist, "private-track-downloads");
  await artist.goto(pool);
  await expect(row(artist, "Night Drive")).toBeVisible();
  await expect(artist.getByRole("button", { name: /^Download/ })).toHaveCount(0);

  // A no counts at once, also for an address from before.
  await artist.goto(`/tracks/${nightDrive}#private-pools`);
  await choice.selectOption({ label: "No, they can only listen" });
  await part.getByRole("button", { name: "Save for Night Crew" }).click();
  await expect(part.getByText("Saved. It counts from now on.")).toBeVisible();
  const again = await listener.request.get(got.url());
  expect(again.status()).toBe(404);
  await listener.goto(pool);
  await expect(row(listener, "Night Drive")).toBeVisible();
  await expect(download()).toHaveCount(0);
});

test("the keyboard alone plays, stops and takes a track out", async () => {
  await artist.setViewportSize(COMPUTER);
  await artist.goto(pool);
  const play = row(artist, "Short Goodbye").getByRole("button", { name: "Play Short Goodbye" });
  await play.focus();
  await artist.keyboard.press("Enter");
  await expect(playing(artist)).toContainText("Short Goodbye");
  await artist.keyboard.press("Enter");
  await expect.poll(() => soundAt(artist)).toBeNull();
  await hold(artist, "Take out Short Goodbye");
  await expect(
    artist.getByText("Short Goodbye is out of this pool. Nobody here hears it any more."),
  ).toBeVisible();
  await expect(artist.getByRole("heading", { name: "Tracks", exact: true })).toBeFocused();
  await expect(row(artist, "Short Goodbye")).toHaveCount(0);
  // Its player went with it.
  await expect(playing(artist)).toHaveCount(0);
  await artist.setViewportSize(PHONE);
});

test("a track that is taken out on its own page is gone for everybody at once", async () => {
  const answer = async (page: Page) => (await page.request.get(sound)).status();
  expect(await answer(listener)).toBe(200);
  await artist.goto(`/tracks/${nightDrive}`);
  await hold(artist, "Take it out of Night Crew");
  const part = artist.getByRole("region", { name: "Private pools" });
  await expect(part).toContainText("It is out of Night Crew.");
  await expect(part).toContainText("It is in no private pool now.");
  // Who heard it stays.
  await expect(part).toContainText("Mara Voss");
  expect(await answer(listener)).toBe(404);
  await listener.goto(pool);
  await expect(listener.getByText("No tracks in here yet.")).toBeVisible();
});

test("archiving takes a track out, also when it comes back later", async () => {
  await artist.goto(`${pool}/add?track=${nightDrive}`);
  await addTrack("Night Drive (Dub)");
  await artist.goto(`/tracks/${nightDrive}`);
  await artist.getByRole("button", { name: "Archive track" }).click();
  await expect(artist.getByRole("button", { name: "Restore track" })).toBeVisible();
  await expect(artist.getByText("Archiving takes it out")).toHaveCount(0);
  await artist.getByRole("button", { name: "Restore track" }).click();
  await expect(artist.getByRole("button", { name: "Archive track" })).toBeVisible();
  await listener.goto(pool);
  await expect(listener.getByText("No tracks in here yet.")).toBeVisible();
});
