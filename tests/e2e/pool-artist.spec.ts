import { expect, test, type Page } from "@playwright/test";
import { becomeListener } from "./support/listener";
import { queryMail } from "./support/mail-database";
import { signInAsNewMember } from "./support/member";
import { inFeed, NEWEST, openFeed, putInFeed } from "./support/pool-feed";
import { fitsSmallPhone, PHONE, shoot } from "./support/screens";

// Runs against the second instance (playwright.config.ts), where the pool is
// open. Listeners meet the artist behind a track (#367). Fictional people only.
test.describe.configure({ mode: "serial" });

const COVER = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600">
  <rect width="600" height="600" fill="#24124a"/><circle cx="300" cy="270" r="140" fill="#ffb14d"/>
  <path d="M0 400h600v200H0z" fill="#170a30"/></svg>`;
const NAME = "About Nova Lights";

let artist: Page;
let listener: Page;
let workspaceId: string;

test.beforeAll(async ({ browser }) => {
  await queryMail("delete from pool_entry");
  artist = await browser.newPage({ viewport: PHONE });
  ({ workspaceId } = await signInAsNewMember(artist, {
    ownWorkspace: true,
    secondInstance: true,
    emailVerified: true,
  }));
  listener = await browser.newPage({ viewport: PHONE });
  for (const page of [artist, listener]) {
    const draw = { contentType: "image/svg+xml", body: COVER };
    await page.route("**/pool/tracks/*/artwork", (route) => route.fulfill(draw));
    await page.route("https://example.com/cover.jpg", (route) => route.fulfill(draw));
  }
  await becomeListener(listener, "Mara Voss");
});
test.afterEach(() => listener.context().setOffline(false));
test.afterAll(async () => {
  await queryMail("delete from pool_entry where workspace_id = $1", [workspaceId]);
  await Promise.all([artist.close(), listener.close()]);
});

const section = () => artist.getByRole("region", { name: "Your profile in the track pool" });
const sheet = () => listener.getByRole("dialog", { name: "Nova Lights" });

test("the artist sees what listeners will get before it is on", async () => {
  await artist.goto("/settings/profile");
  await expect(section().getByText("Save your artist profile first.")).toBeVisible();
  await expect(section().getByRole("button")).toHaveCount(0);

  await queryMail(
    `insert into artist_profile (workspace_id, display_name, bio, signature, links)
     values ($1, 'Nova Lights', $2, 'Nova, private line', $3)`,
    [
      workspaceId,
      "Techno from a small room with one window.\nTwo records a year, all made on old machines.",
      JSON.stringify({
        soundcloud: "https://soundcloud.com/nova-lights-example",
        instagram: "https://instagram.com/nova.lights.example",
        website: "https://example.com/nova",
      }),
    ],
  );
  await putInFeed(workspaceId, { title: "Night Drive", bpm: 124, artwork: true });
  await putInFeed(workspaceId, {
    title: "Low Tide",
    version: "Extended Mix",
    artist: "Nova Lights",
    bpm: 128,
    musicalKey: "8A",
    artwork: true,
    hoursAgo: 2,
  });
  await putInFeed(workspaceId, { title: "Side Door", artist: "Ghost Example", hoursAgo: 3 });

  await artist.reload();
  const preview = section().getByRole("group", { name: "What listeners see" });
  await expect(preview.getByText("Techno from a small room")).toBeVisible();
  await expect(preview.getByRole("link")).toHaveText(["SoundCloud", "Instagram", "Website"]);
  await expect(preview.getByRole("listitem").filter({ hasText: "BPM" })).toHaveCount(2);
  await expect(preview.getByText("Side Door")).toHaveCount(0);
  await expect(section().getByText("private line")).toHaveCount(0);
  await expect(section().getByRole("status")).toHaveText("Nobody sees this now.");
});

test("a name opens nothing while it is off", async () => {
  await openFeed(listener);
  await expect(inFeed(listener, "Night Drive").getByText("Nova Lights")).toBeVisible();
  await expect(listener.getByRole("button", { name: NAME })).toHaveCount(0);
});

test("a press turns it on, and saving the profile leaves it on", async () => {
  await shoot(artist, "settings-off");
  await section().getByRole("button", { name: "Show it to listeners" }).click();
  await expect(section().getByRole("status")).toHaveText("Listeners can see this now.");
  await artist.getByRole("button", { name: "Save profile" }).click();
  await expect(artist.getByText("Saved", { exact: false }).first()).toBeVisible();
  await expect(section().getByRole("status")).toHaveText("Listeners can see this now.");
  await fitsSmallPhone(artist, "settings");
  await shoot(artist, "settings-on");
});

test("a listener reads who made a track, and goes on to another one", async () => {
  await openFeed(listener);
  await shoot(listener, "feed");
  const name = inFeed(listener, "Night Drive").getByRole("button", { name: NAME });
  // By keyboard alone.
  await name.focus();
  await name.press("Enter");
  await expect(sheet().getByText("Techno from a small room")).toBeVisible();
  await expect(sheet().getByText("private line")).toHaveCount(0);
  const soundcloud = sheet().getByRole("link", { name: "SoundCloud" });
  await expect(soundcloud).toHaveAttribute("rel", "noopener noreferrer");
  await expect(soundcloud).toHaveAttribute("href", "https://soundcloud.com/nova-lights-example");
  // Neither the track on the screen, nor the one under another name.
  await expect(sheet().getByRole("link", { name: /Night Drive|Side Door/ })).toHaveCount(0);
  await fitsSmallPhone(listener, "sheet");
  await shoot(listener, "sheet");

  await listener.keyboard.press("Escape");
  await expect(sheet()).toBeHidden();
  await expect(name).toBeFocused();

  await name.click();
  await sheet().getByRole("link", { name: "Low Tide Extended Mix" }).click();
  await expect(inFeed(listener, "Low Tide")).toBeVisible();
  await expect(sheet()).toBeHidden();
  await expect(listener).toHaveURL(/\?track=/);
});

test("a track under another name does not lead to the profile", async () => {
  const [hidden] = await queryMail<{ id: string }>(
    `select id from pool_entry where workspace_id = $1 and title = 'Side Door'`,
    [workspaceId],
  );
  await openFeed(listener, `/pool?track=${hidden!.id}`);
  const slide = inFeed(listener, "Side Door");
  await expect(slide.getByText("Ghost Example")).toBeVisible();
  await expect(slide.getByRole("button", { name: /^About/ })).toHaveCount(0);
});

test("without a connection the window says it, and the next try works", async () => {
  await openFeed(listener, NEWEST);
  const name = inFeed(listener, "Night Drive").getByRole("button", { name: NAME });
  await expect(name).toBeVisible();
  await listener.context().setOffline(true);
  await name.click();
  await expect(sheet().getByText("That did not work.")).toBeVisible();
  await listener.context().setOffline(false);
  await sheet().getByRole("button", { name: "Try again" }).click();
  await expect(sheet().getByText("Techno from a small room")).toBeVisible();
  await listener.keyboard.press("Escape");

  // Turned off meanwhile: the name on the open page opens an empty window.
  await artist.goto("/settings/profile");
  await section().getByRole("button", { name: "Stop showing it" }).click();
  await expect(section().getByRole("status")).toHaveText("Nobody sees this now.");
  await name.click();
  await expect(sheet().getByText("This is not shown any more.")).toBeVisible();
  await expect(sheet().getByText("Techno from a small room")).toHaveCount(0);
});
