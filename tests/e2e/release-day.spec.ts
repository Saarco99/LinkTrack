import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import { E2E_DATABASE_URL } from "./config";
import {
  readListenLink,
  seedListenLinkForRelease,
  seedListenLinkForTrack,
} from "./support/listening";
import { openDisclosure } from "./support/disclosure";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { seedRelease } from "./support/releases";
import { giveTracksAudio } from "./support/campaign-message";

// Fictional data only: example.com addresses and made-up names (CLAUDE.md §9).

test.skip(
  !canReachDatabase || !!process.env.E2E_EXTERNAL_BASE_URL,
  "needs the suite's isolated database to seed a track and read its store presses",
);

const PHONE = { width: 390, height: 844 };
const BEATPORT = "https://www.beatport.com/track/night-drive/1";
const SMART = "https://example.com/night-drive";
/** Workspaces the suite makes are in UTC. */
const TODAY = new Date().toISOString().slice(0, 10);
/** Set to a folder to keep phone-width screenshots of the three screens. */
const SHOTS = process.env.RELEASE_DAY_SCREENSHOTS;

async function query<Row extends object>(sql: string, values: unknown[] = []): Promise<Row[]> {
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    return (await pool.query<Row>(sql, values)).rows;
  } finally {
    await pool.end();
  }
}

/** The phone's screen as the person sees it; sticky bars would cover a full-page capture. */
async function shot(page: import("@playwright/test").Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

test("an artist puts a track out on a phone and the recipient sees Out now", async ({
  page,
  browser,
}) => {
  await page.setViewportSize(PHONE);
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const [track] = await query<{ id: string }>(
    "insert into track (workspace_id, title) values ($1, 'Night Drive') returning id",
    [workspaceId],
  );
  if (!track) throw new Error("no track");
  await giveTracksAudio(workspaceId);
  // The account the supporter's email went from; a thank-you email needs one too.
  await query(
    `insert into channel_account (workspace_id, label, from_name, from_email, smtp_host,
       smtp_port, smtp_security, smtp_username, credentials_encrypted)
     values ($1, 'Studio', 'Nova Lights', 'nova@example.com', 'smtp.example.com', 587, 'starttls',
       'nova@example.com', 'not-used-by-this-spec')`,
    [workspaceId],
  );
  // A supporter: their visit played the track, so the thank-you draft has someone.
  const { token, linkId } = await seedListenLinkForTrack(workspaceId, track.id, { plays: 1 });

  await page.goto(`/tracks/${track.id}`);
  await openDisclosure(page, "Release day");
  await page.getByRole("link", { name: "Set release day" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Release day" })).toBeVisible();

  // Error state: an address that is not https is refused.
  await page.getByLabel("Link 1").fill("http://example.com/night-drive");
  await page.getByRole("button", { name: "Save release day" }).click();
  await expect(page.getByText("Enter a full link that starts with https://.")).toBeVisible();
  // The date starts empty, so adding a link never puts the track out by itself.
  await expect(page.getByLabel("Release date")).toHaveValue("");
  await expect(page.getByLabel("Release date")).toHaveAttribute("aria-invalid", "true");

  await page.getByLabel("Link 1").fill(BEATPORT);
  await expect(page.getByLabel("Button name 1")).toHaveAttribute("placeholder", "Beatport");
  await page.getByLabel("Link 2").fill(SMART);
  await page.getByLabel("Button name 2").fill("Everywhere");
  await page.getByLabel("Release date").evaluate((element) => element.scrollIntoView());
  await page.getByLabel("Release date").fill(TODAY);
  await shot(page, "release-day-form");

  // Today would put it out: one press only asks, and "Not yet" changes nothing.
  await page.getByRole("button", { name: "Put it out now" }).click();
  const question = page.getByRole("group", { name: "Put Night Drive out now?" });
  await expect(question).toContainText("lose the player");
  await expect(question.getByRole("button", { name: "Not yet" })).toBeInViewport({ ratio: 1 });
  await shot(page, "release-day-question");
  await question.getByRole("button", { name: "Not yet" }).click();
  await expect(question).toHaveCount(0);
  const stillPrivate = await query<{ released: boolean }>(
    "select released_at is not null as released from track where id = $1",
    [track.id],
  );
  expect(stillPrivate).toEqual([{ released: false }]);
  await expect(page.getByLabel("Link 1")).toHaveValue(BEATPORT);
  await page.getByRole("button", { name: "Put it out now" }).click();
  await question.getByRole("button", { name: "Yes, put it out" }).click();

  await expect(
    page.getByText("It's out. The listening pages now show your store buttons."),
  ).toBeVisible();
  await expect(page.getByText("Your thank-you note is ready to review.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Not out yet" })).toBeVisible();

  // Nothing was sent: the thank-you note waits as a draft.
  const states = await query<{ state: string }>(
    `select m.state from message m
       join campaign_recipient r on r.id = m.campaign_recipient_id
       join campaign c on c.id = r.campaign_id
      where c.workspace_id = $1 and c.release_thanks`,
    [workspaceId],
  );
  expect(states).toEqual([{ state: "draft" }]);

  await page.goto("/dashboard");
  await expect(
    page.getByText("Night Drive is out today. Your thank-you note is ready to review."),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Review the note" })).toBeVisible();
  await page
    .getByText("Night Drive is out today. Your thank-you note is ready to review.")
    .evaluate((element) => element.scrollIntoView({ block: "center" }));
  await shot(page, "home-reminder");

  // The recipient, on their own phone, without the artist's session.
  const recipient = await browser.newContext({ viewport: PHONE });
  await recipient.route("https://www.beatport.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "<p>Beatport</p>" }),
  );
  const listener = await recipient.newPage();
  await listener.goto(`/l/${token}`);
  await expect(listener.getByRole("heading", { level: 1 })).toContainText("Night Drive");
  await expect(listener.getByRole("heading", { name: "Out now" })).toBeVisible();
  const beatport = listener.getByRole("link", { name: /^Beatport/ });
  await expect(beatport).toHaveAttribute("href", BEATPORT);
  await expect(listener.getByRole("link", { name: /^Everywhere/ })).toHaveAttribute("href", SMART);
  // The private player and downloads are gone; the opt-out link stays.
  await expect(listener.locator("audio, iframe")).toHaveCount(0);
  await expect(listener.getByRole("link", { name: "Download" })).toHaveCount(0);
  await expect(listener.getByRole("button", { name: "Send feedback" })).toHaveCount(0);
  await expect(listener.getByRole("link", { name: "Do not contact me again" })).toBeVisible();
  await expect(listener.getByText(/which store button you press/)).toBeVisible();
  await shot(listener, "out-now");
  expect(await listener.request.get(`/l/${token}/audio?copy=1`).then((r) => r.status())).toBe(404);

  await expect.poll(async () => (await readListenLink(linkId)).link?.sessions).toBe(1);
  const opened = listener.context().waitForEvent("page");
  await beatport.click();
  await (await opened).close();
  await expect
    .poll(async () =>
      query<{ store: string; url: string }>(
        "select store, url from release_click where listen_link_id = $1",
        [linkId],
      ),
    )
    .toEqual([{ store: "Beatport", url: BEATPORT }]);
  // A press on a store button is never a play.
  expect((await readListenLink(linkId)).link?.plays).toBe(1);
  await recipient.close();

  // The artist sees the press on the track page.
  await page.goto(`/tracks/${track.id}`);
  await openDisclosure(page, "Release day");
  await expect(page.getByText("1 press")).toBeVisible();

  // Not out yet: the thank-you note stays, but it can't be approved until the track is out again.
  await page.getByRole("button", { name: "Not out yet" }).click();
  await expect(page.getByRole("button", { name: "Not out yet" })).toHaveCount(0);
  const [thanks] = await query<{ id: string }>(
    "select id from campaign where workspace_id = $1 and release_thanks",
    [workspaceId],
  );
  if (!thanks) throw new Error("no thank-you campaign");
  await page.goto(`/campaigns/${thanks.id}/review`);
  await expect(
    page.getByText(/^This thank-you waits until the track is out again\./),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /^Approve and send/ })).toHaveCount(0);
});

test("a release whose every track is out shows where to find each, and no empty player", async ({
  page,
  browser,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const { releaseId, trackIds } = await seedRelease(workspaceId, "Harbour Lights EP", [
    "Night Drive",
    "Slow Tide",
  ]);
  const { token } = await seedListenLinkForRelease(workspaceId, releaseId);
  for (const [index, trackId] of trackIds.entries()) {
    await query(
      `update track set status = 'released', release_date = current_date,
         release_day_set_at = now(), released_at = now()
       where id = $1`,
      [trackId],
    );
    await query(
      `insert into track_release_link (workspace_id, track_id, position, url)
       values ($1, $2, 1, $3)`,
      [workspaceId, trackId, `https://www.beatport.com/track/${index + 1}/1`],
    );
  }

  const listener = await (await browser.newContext()).newPage();
  await listener.goto(`/l/${token}`);
  await expect(
    listener.getByRole("heading", { level: 1, name: "Harbour Lights EP" }),
  ).toBeVisible();
  const list = listener.getByRole("list", { name: "Tracks on this release" });
  for (const title of ["Night Drive", "Slow Tide"]) {
    await expect(
      list.getByRole("list", { name: `Where to find ${title}` }).getByRole("link", {
        name: /Beatport/,
      }),
    ).toBeVisible();
  }
  // Nothing on it can play, so there is no player saying the audio is missing.
  await expect(listener.getByText("The audio is not available right now.")).toHaveCount(0);
  await expect(listener.getByText("This track is not available right now.")).toHaveCount(0);
  await expect(listener.getByRole("button", { name: /^(Start|Play) / })).toHaveCount(0);
  await expect(listener.getByRole("button", { name: "I'll play it" })).toHaveCount(0);
  await listener.context().close();
});

test("a release link whose plays are used up says so, with no empty player", async ({
  page,
  browser,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const { releaseId } = await seedRelease(workspaceId, "Harbour Lights EP", [
    "Night Drive",
    "Slow Tide",
  ]);
  const { token } = await seedListenLinkForRelease(workspaceId, releaseId, {
    playLimit: 2,
    plays: 2,
  });
  const listener = await (await browser.newContext()).newPage();
  await listener.goto(`/l/${token}`);
  await expect(
    listener.getByRole("heading", { level: 1, name: "Harbour Lights EP" }),
  ).toBeVisible();
  await expect(listener.getByText("You have used every play of this promo.")).toBeVisible();
  await expect(listener.getByText("The audio is not available right now.")).toHaveCount(0);
  await expect(listener.getByRole("button", { name: /^(Start|Play) / })).toHaveCount(0);
  await listener.context().close();
});
