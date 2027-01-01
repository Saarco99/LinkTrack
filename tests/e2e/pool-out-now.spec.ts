import { expect, test, type Page } from "@playwright/test";
import { openDisclosure } from "./support/disclosure";
import { becomeListener } from "./support/listener";
import { queryMail } from "./support/mail-database";
import { signInAsNewMember } from "./support/member";
import { fitsSmallPhone, PHONE, shoot } from "./support/screens";

// Runs against the second instance (playwright.config.ts), where the pool is
// open. A track left the pool, and now it comes out (#363). Fictional people only.
test.describe.configure({ mode: "serial" });

const BEATPORT = "https://www.beatport.com/track/glass-harbour/1";
const TODAY = new Date().toISOString().slice(0, 10);
const NEXT_YEAR = `${new Date().getUTCFullYear() + 1}-06-01`;

let artist: Page;
let listener: Page;
let workspaceId: string;
let trackId: string;
let listenerId: string;

test.beforeAll(async ({ browser }) => {
  [artist, listener] = await Promise.all([browser.newPage(), browser.newPage()]);
  for (const page of [artist, listener]) await page.setViewportSize(PHONE);
  ({ workspaceId } = await signInAsNewMember(artist, {
    ownWorkspace: true,
    secondInstance: true,
    emailVerified: true,
  }));
  await queryMail("insert into artist_profile (workspace_id, display_name) values ($1, $2)", [
    workspaceId,
    "Nova Lights",
  ]);
  listenerId = await becomeListener(listener, "Mara Voss");
  const [track] = await queryMail<{ id: string }>(
    `insert into track (workspace_id, title, version, artist_display)
     values ($1, 'Glass Harbour', 'Extended Mix', 'Nova Lights & Ivo') returning id`,
    [workspaceId],
  );
  trackId = track!.id;
  // Liked while it was in the pool, which is a while ago.
  await queryMail(
    `with stay as (
       insert into pool_entry (workspace_id, track_id, title, genres, starts_at, ends_at)
       values ($1, $2, 'Glass Harbour', '{techno}', now() - interval '20 days', now() - interval '6 days')
       returning id, workspace_id
     )
     insert into pool_reaction (entry_id, workspace_id, user_id, liked_at)
     select id, workspace_id, $3, now() - interval '10 days' from stay`,
    [workspaceId, trackId, listenerId],
  );
});
test.afterAll(async () => {
  await queryMail("delete from pool_entry where workspace_id = $1", [workspaceId]);
  await Promise.all([artist.close(), listener.close()]);
});

test("the release day form asks first, and says how many people it reaches", async () => {
  await artist.goto(`/tracks/${trackId}/release-day`);
  const people = artist.getByRole("group", { name: "People in the track pool" });
  const box = people.getByRole("checkbox", { name: "Tell those who liked it that it is out" });
  await expect(box).not.toBeChecked();
  await expect(people).toContainText("1 person liked it or would play it.");
  // The very words that they read.
  await expect(people).toContainText(
    "Glass Harbour (Extended Mix) by Nova Lights & Ivo is out now. You liked it.",
  );
  await artist.getByLabel("Link 1").fill(BEATPORT);

  // Set ahead without the tick, nobody hears of it, and the track page says so.
  await artist.getByLabel("Release date").fill(NEXT_YEAR);
  await artist.getByRole("button", { name: "Save release day" }).click();
  await expect(artist.getByText(/They will not hear that it is out/)).toBeVisible();

  await artist.getByRole("link", { name: "Change" }).click();
  await expect(box).not.toBeChecked();
  await box.check();
  // An answer with an error keeps the tick.
  await artist.getByLabel("Link 2").fill("http://example.com/glass");
  await artist.getByLabel("Release date").fill(TODAY);
  await artist.getByRole("button", { name: "Put it out now" }).click();
  await expect(artist.getByText("Enter a full link that starts with https://.")).toBeVisible();
  await expect(box).toBeChecked();
  await artist.getByLabel("Link 2").fill("");
  await fitsSmallPhone(artist, "release-form");
  await shoot(artist, "release-form");
  await artist.getByRole("button", { name: "Put it out now" }).click();
  const question = artist.getByRole("group", { name: "Put Glass Harbour out now?" });
  await expect(question).toContainText("1 person in the track pool gets the notice");
  await shoot(artist, "release-question");
  await question.getByRole("button", { name: "Yes, put it out" }).click();
  await expect(
    artist.getByText("1 person in the track pool liked it and gets a notice that it is out."),
  ).toBeVisible();
  await shoot(artist, "release-track-page");
});

test("the listener finds the notice and the store buttons", async () => {
  // The suite runs no worker, which does this within five minutes.
  await queryMail(
    `insert into pool_notification (user_id, kind, entry_id, workspace_id)
     select $1, 'out_now', id, workspace_id from pool_entry where workspace_id = $2`,
    [listenerId, workspaceId],
  );
  await queryMail("update pool_out_now set told = 1 where track_id = $1", [trackId]);
  await listener.goto("/pool/inbox?show=notifications");
  const notice = listener.getByRole("listitem").filter({ hasText: "is out now. You liked it." });
  await expect(notice).toContainText("Glass Harbour (Extended Mix) by Nova Lights & Ivo");
  const store = notice.getByRole("link", { name: /^Beatport/ });
  await expect(store).toHaveAttribute("href", BEATPORT);
  await expect(store).toHaveAttribute("rel", /noreferrer/);
  await fitsSmallPhone(listener, "notice");
  await shoot(listener, "notice");

  await listener.goto("/pool/mine");
  const liked = listener.getByRole("region", { name: "All your tracks" }).getByRole("listitem");
  await expect(liked.first()).toContainText("Out now");
  await expect(liked.getByRole("link", { name: /^Beatport/ })).toHaveAttribute("href", BEATPORT);
  await shoot(listener, "mine-out-now");
});

test("the artist sees that it went out, and Not out yet takes it back", async () => {
  await artist.goto(`/tracks/${trackId}`);
  await openDisclosure(artist, "Release day");
  await expect(
    artist.getByText("1 person in the track pool got the notice that it is out."),
  ).toBeVisible();
  await artist.goto(`/tracks/${trackId}/release-day`);
  await expect(artist.getByRole("group", { name: "People in the track pool" })).toContainText(
    "1 person got the notice. Nobody gets it a second time.",
  );
  await artist.goto(`/tracks/${trackId}`);
  await openDisclosure(artist, "Release day");
  await artist.getByRole("button", { name: "Not out yet" }).click();
  await expect(artist.getByRole("link", { name: "Set release day" })).toBeVisible();
  await listener.goto("/pool/inbox?show=notifications");
  await expect(listener.getByText(/Nothing new/)).toBeVisible();
  await listener.goto("/pool/mine");
  await expect(listener.getByText("Glass Harbour", { exact: true })).toBeVisible();
  await expect(listener.getByText("Out now")).toHaveCount(0);
});
