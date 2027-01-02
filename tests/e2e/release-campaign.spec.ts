import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { openSettings } from "./support/campaign-settings";
import { pulseWav } from "./support/audio";
import { query } from "./support/campaign-message";
import { approveAll, openMessage } from "./support/campaign-review";
import { openDisclosure } from "./support/disclosure";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { storeStreamCopy } from "./support/stream-copy";
import { seedSender, shot } from "./support/releases";

test.skip(
  !canReachDatabase || !!process.env.E2E_EXTERNAL_BASE_URL,
  "needs the suite's isolated database and app to upload audio",
);

// Fictional people and example.com addresses only (CLAUDE.md §9). The worker
// does not run here, so the email waits in the queue; its delivery through a
// real mail server is in services/campaign-release.int.test.ts.

const TRACKS = ["Night Drive", "Slow Tide", "Glass Harbour", "Low Sun", "Last Ferry"];
const BEATPORT = "https://www.beatport.com/track/low-sun/1";

/** An upload with the copy that listeners hear. */
async function uploadTrack(page: Page, workspaceId: string, title: string): Promise<void> {
  await page.goto("/tracks/new");
  await page.getByLabel("Title", { exact: true }).fill(title);
  await page.getByRole("button", { name: "Create track" }).click();
  await expect(page).toHaveURL(/\/tracks\/[0-9a-f-]{36}$/);
  // Long enough for a play, which needs more than 5 seconds of listening.
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: "master.wav", mimeType: "audio/wav", buffer: pulseWav(6) });
  await expect(page.getByRole("slider", { name: `Position in ${title}` })).toBeVisible();
  await storeStreamCopy(workspaceId, page.url().split("/").at(-1) ?? "", pulseWav(6));
}

/** The titles on the release editor, in order. */
const editorOrder = (page: Page) =>
  page
    .getByRole("group", { name: /Tracks in the order they play/ })
    .getByRole("listitem")
    .locator("span.font-medium")
    .allTextContents();

async function makeRelease(page: Page, title: string, tracks: readonly string[]): Promise<string> {
  await page.goto("/tracks/releases/new");
  await page.getByLabel("EP or album title").fill(title);
  for (const track of tracks) {
    await page.getByRole("combobox", { name: "Track to add" }).selectOption({ label: track });
    await page.getByRole("button", { name: "Add track" }).click();
  }
  return page.url();
}

/** The track names on a listening page, in the order they play. */
const pageOrder = (list: Locator) =>
  list.getByRole("listitem").locator("p.font-medium").allTextContents();

async function seedPeople(workspaceId: string) {
  await seedSender(workspaceId);
  await query(
    `insert into contact (workspace_id, name, email, email_normalized)
     values ($1, 'Mara Example', 'mara-album@example.com', 'mara-album@example.com')`,
    [workspaceId],
  );
  await query(
    `insert into contact (workspace_id, name, alias, soundcloud_url, soundcloud_url_normalized)
     values ($1, 'Theo Example', 'DJ Theo', 'https://soundcloud.com/theo-example',
       'https://soundcloud.com/theo-example')`,
    [workspaceId],
  );
}

/** What the link did with each track, in the release's order now. */
const perTrack = (linkId: string) =>
  query<{
    title: string;
    plays: number;
    depth: number;
    will_play: string | null;
    downloads: number;
  }>(
    `select t.title, coalesce(lt.plays, 0) as plays, coalesce(lt.max_depth_percent, 0) as depth,
       lt.will_play, coalesce(lt.downloads, 0) as downloads
     from listen_link l
     join campaign_recipient cr on cr.id = l.campaign_recipient_id
     join campaign c on c.id = cr.campaign_id
     join release_track rt on rt.release_id = c.release_id
     join track t on t.id = rt.track_id
     left join listen_link_track lt on lt.listen_link_id = l.id and lt.track_id = t.id
     where l.id = $1 order by rt.position`,
    [linkId],
  );

test("a release campaign, from making the release to its results", async ({
  page,
  browser,
  context,
}) => {
  test.setTimeout(240_000);
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await seedPeople(workspaceId);
  for (const title of TRACKS) await uploadTrack(page, workspaceId, title);

  // Two releases: an EP of two tracks and an album of five, each put in order.
  await test.step("make an EP and an album", async () => {
    await makeRelease(page, "Harbour Lights EP", ["Night Drive", "Slow Tide"]);
    await page.getByRole("button", { name: "Move Slow Tide up" }).click();
    await expect.poll(() => editorOrder(page)).toEqual(["Slow Tide", "Night Drive"]);
    await page.getByRole("button", { name: "Create EP or album" }).click();
    await expect(page.getByText("Your EP or album is saved.")).toBeVisible();

    await makeRelease(page, "Night Ferry", TRACKS);
    const up = page.getByRole("button", { name: "Move Last Ferry up" });
    await up.focus();
    await page.keyboard.press("Enter");
    await expect
      .poll(() => editorOrder(page))
      .toEqual(["Night Drive", "Slow Tide", "Glass Harbour", "Last Ferry", "Low Sun"]);
    await page.getByRole("button", { name: "Create EP or album" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Night Ferry" })).toBeVisible();
  });
  const albumUrl = page.url().replace(/\?.*$/, "");

  await test.step("start a campaign that sends the album", async () => {
    await page.getByRole("link", { name: "Start a campaign" }).click();
    await page.getByLabel("Campaign name").fill("Album promo");
    await openSettings(page);
    await page.getByLabel("Allow downloads").check();
    await page.getByRole("button", { name: "Next: pick people" }).click();
    await expect(page.getByRole("term").filter({ hasText: "EP or album:" })).toBeVisible();
    await page.getByLabel("Mara Example", { exact: true }).check();
    await page.getByLabel("Theo Example · DJ Theo", { exact: true }).check();
    await page.getByRole("button", { name: "Next: write the message" }).click();
  });

  await test.step("write it with merge fields", async () => {
    const subject = page.getByRole("textbox", { name: "Subject" });
    const body = page.getByRole("textbox", { name: "Message" });
    await subject.fill("{{track}} for {{first_name}}");
    // A track's own details are not the release's: the message says so plainly.
    await body.fill("Hi {{nickname}},\n\n{{track}} ({{bpm}} BPM):\n{{listen_link}}");
    await expect(
      page.getByText("“BPM” is about one track, and this campaign sends an EP or album."),
    ).toBeVisible();
    await shot(page, "20-release-track-field");
    await body.fill("Hi {{nickname}},\n\n{{track}} by {{artist}}:\n{{listen_link}}\n\n{{artist}}");
    await expect(page.getByText(/is about one track/)).toHaveCount(0);
    await page.getByRole("button", { name: "Next: review 2 messages" }).click();
  });

  await test.step("review and approve", async () => {
    const mara = await openMessage(page, "Mara Example · Email");
    await expect(mara).toContainText("Night Ferry for Mara");
    await expect(mara).toContainText("Night Ferry by Nova Lights:");
    const theo = await openMessage(page, "Theo Example · SoundCloud");
    await expect(theo).toContainText("Hi DJ Theo,");
    await approveAll(page, 2, { byHand: true });
  });
  // The email waits for the worker, with its text as approved.
  expect(
    await query<{ state: string; subject: string }>(
      `select m.state, m.subject from message m
       join campaign_recipient cr on cr.id = m.campaign_recipient_id
       where m.workspace_id = $1 and cr.channel = 'email'`,
      [workspaceId],
    ),
  ).toEqual([{ state: "queued", subject: "Night Ferry for Mara" }]);

  const token = await test.step("send Theo's message by hand", async () => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await context.route("https://soundcloud.com/**", (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: "<title>Profile</title>" }),
    );
    await page.goto("/sent/queue");
    const item = page.getByRole("article", { name: "Theo Example" });
    await item.getByRole("button", { name: "More" }).click();
    await item.getByRole("button", { name: "Copy only" }).click();
    const markSent = item.getByRole("button", { name: "Mark as sent" });
    await expect(markSent).toBeEnabled();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toContain("Night Ferry by Nova Lights:");
    await markSent.click();
    await expect(page.getByText("All done. Nothing left to send by hand.")).toBeVisible();
    for (const tab of context.pages()) if (tab !== page) await tab.close();
    return /\/l\/([A-Za-z0-9_-]{22})\n/.exec(copied)?.[1] ?? "";
  });
  const [link] = await query<{ id: string }>(
    `select l.id from listen_link l where l.workspace_id = $1 and l.token_issued_at is not null`,
    [workspaceId],
  );
  const linkId = link?.id ?? "";

  const listening = await browser.newContext();
  const listener = await listening.newPage();
  const list = listener.getByRole("list", { name: "Tracks on this release" });
  const row = (name: string) => list.getByRole("listitem").filter({ hasText: name });
  await test.step("Theo listens track by track", async () => {
    await listener.goto(`/l/${token}`);
    await expect(listener.getByRole("heading", { level: 1, name: "Night Ferry" })).toBeVisible();
    await expect(listener.getByText("5 tracks", { exact: true })).toBeVisible();
    expect(await pageOrder(list)).toEqual([
      "1. Night Drive",
      "2. Slow Tide",
      "3. Glass Harbour",
      "4. Last Ferry",
      "5. Low Sun",
    ]);
    await expect(listener.getByText("Your downloads carry an inaudible mark")).toBeVisible();

    // A few seconds is not a play.
    await list.getByRole("button", { name: "Start Night Drive" }).click();
    const position = listener.getByRole("slider", { name: "Position in Night Drive" });
    await expect
      .poll(async () => Number(await position.getAttribute("aria-valuenow")))
      .toBeGreaterThan(1);
    await list.getByRole("button", { name: "Stop Night Drive" }).click();

    // Track 4 plays to its end, and track 5 starts by itself.
    await list.getByRole("button", { name: "Start Last Ferry" }).click();
    await expect(list.getByRole("button", { name: "Stop Low Sun" })).toBeVisible({
      timeout: 15_000,
    });
    await expect(list.getByRole("button", { name: "Start Low Sun" })).toBeVisible({
      timeout: 15_000,
    });

    await row("Last Ferry").getByRole("button", { name: "I'll play it" }).click();
    await expect(row("Last Ferry").getByRole("button", { name: "I'll play it" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await row("Low Sun").getByRole("button", { name: "Maybe" }).click();
    await expect(row("Low Sun").getByRole("button", { name: "Maybe" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // One rating and comment for the whole release. A release is never
    // credited on its own, so the page does not ask to.
    await listener.locator('label[for="rating-4"]').click();
    await listener.getByLabel("Comment").fill("Last Ferry closes my sets now.");
    await listener.getByLabel("Your favourite track").selectOption({ label: "Last Ferry" });
    await expect(listener.getByLabel("Credit me in the artist's support list")).toHaveCount(0);
    await listener.getByRole("button", { name: "Send feedback" }).click();
    await expect(listener.getByText("Thank you. Your feedback was saved.")).toBeVisible();

    const [download] = await Promise.all([
      listener.waitForEvent("download"),
      listener.getByRole("link", { name: "Download Low Sun" }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("Nova Lights - Low Sun.wav");
    await shot(listener, "21-album-listening");
  });

  await expect
    .poll(() => perTrack(linkId), { timeout: 15_000 })
    .toEqual([
      { title: "Night Drive", plays: 0, depth: 0, will_play: null, downloads: 0 },
      { title: "Slow Tide", plays: 0, depth: 0, will_play: null, downloads: 0 },
      { title: "Glass Harbour", plays: 0, depth: 0, will_play: null, downloads: 0 },
      { title: "Last Ferry", plays: 1, depth: 100, will_play: "yes", downloads: 0 },
      { title: "Low Sun", plays: 1, depth: 100, will_play: "maybe", downloads: 1 },
    ]);
  // Each downloaded track has its own mark.
  expect(
    await query<{ title: string }>(
      `select t.title from download_mark m join track t on t.id = m.track_id
       where m.listen_link_id = $1`,
      [linkId],
    ),
  ).toEqual([{ title: "Low Sun" }]);

  await test.step("the results, track by track", async () => {
    const campaignId =
      (
        await query<{ id: string }>(`select id from campaign where workspace_id = $1`, [
          workspaceId,
        ])
      )[0]?.id ?? "";
    await page.goto(`/campaigns/${campaignId}/review`);
    const report = page.getByRole("region", { name: "Campaign results" });
    await expect(report.getByRole("progressbar", { name: "Played" })).toHaveAttribute(
      "aria-valuenow",
      "1",
    );
    const tracks = report.getByRole("region", { name: "Track by track" });
    const card = (name: string) => tracks.getByRole("listitem").filter({ hasText: name }).first();
    await expect(card("4. Last Ferry")).toContainText("Played1");
    await expect(card("1. Night Drive")).toContainText("Played0");
    await tracks.getByText("Who listened to Last Ferry, and where").click();
    await expect(
      tracks.getByText("1 play, listened to the end · will play it · favourite track"),
    ).toBeVisible();
    // One listener: the heat map waits for three, so nobody can be singled out.
    await expect(
      card("4. Last Ferry").getByText(
        "The heat map appears once 3 people have listened. So far: 1.",
      ),
    ).toBeVisible();
    await shot(page, "22-album-results");

    const [csvFile] = await Promise.all([
      page.waitForEvent("download"),
      report.getByRole("link", { name: "Download as a spreadsheet" }).click(),
    ]);
    const csv = (await readFile((await csvFile.path()) ?? "", "utf8")).trim().split("\r\n");
    expect(csv[0]).toContain('"Last Ferry: plays","Last Ferry: heard (%)"');
    const theo = csv.find((line) => line.includes("Theo Example")) ?? "";
    expect(theo).toContain('"Album promo","Night Ferry","Theo Example"');
    expect(theo).toContain('"1","100","Yes","0","Yes","1","100","Yes","1","Maybe"');
    // The favourite, then the three columns about what he wrote and one for own questions.
    expect(theo).toMatch(/"Last Ferry"(,[^,]*){4}$/);
  });

  await test.step("Home names the track Theo played, not just the release", async () => {
    await page.goto("/dashboard");
    const latest = page.getByRole("region", { name: "Latest activity" });
    await expect(latest.getByText("played Last Ferry · Night Ferry")).toBeVisible();
    await expect(latest.getByText("played the track")).toHaveCount(0);
  });

  await test.step("Low Sun comes out: Theo is thanked, and his page shows the store", async () => {
    await page.getByRole("link", { name: "Tracks" }).first().click();
    await page.getByRole("link", { name: "Low Sun" }).click();
    await openDisclosure(page, "Release day");
    await page.getByRole("link", { name: "Set release day" }).click();
    await page.getByLabel("Link 1").fill(BEATPORT);
    await page.getByLabel("Release date").fill(new Date().toISOString().slice(0, 10));
    await page.getByRole("button", { name: "Put it out now" }).click();
    await page.getByRole("button", { name: "Yes, put it out" }).click();
    await expect(page.getByText("Your thank-you note is ready to review.")).toBeVisible();
    const thanked = await query<{ name: string }>(
      `select co.name from campaign c
       join campaign_recipient cr on cr.campaign_id = c.id
       join contact co on co.id = cr.contact_id
       where c.workspace_id = $1 and c.release_thanks`,
      [workspaceId],
    );
    expect(thanked).toEqual([{ name: "Theo Example" }]);

    await listener.reload();
    const out = row("Low Sun");
    await expect(out.getByText("Out now")).toBeVisible();
    await expect(out.getByRole("link", { name: /^Beatport/ })).toHaveAttribute("href", BEATPORT);
    await expect(out.getByRole("button", { name: "I'll play it" })).toHaveCount(0);
    await expect(out.getByRole("link", { name: "Download Low Sun" })).toHaveCount(0);
    await expect(out.getByText("This track is not available right now.")).toHaveCount(0);
    await shot(listener, "23-album-out-now");
  });

  await test.step("edit the album after sending: Theo's link follows", async () => {
    await page.goto(albumUrl);
    await expect(
      page.getByText(
        "1 person has a link to this EP or album. They see your changes as soon as you save.",
      ),
    ).toBeVisible();
    await page.getByRole("button", { name: "Remove Night Drive" }).click();
    await page.getByRole("button", { name: "Move Low Sun up" }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Changes saved.")).toBeVisible();
    await listener.reload();
    await expect(listener.getByText("4 tracks", { exact: true })).toBeVisible();
    expect(await pageOrder(list)).toEqual([
      "1. Slow Tide",
      "2. Glass Harbour",
      "3. Low Sun",
      "4. Last Ferry",
    ]);
  });
  await listening.close();

  await test.step("copy the campaign to the EP", async () => {
    await page.goto("/campaigns");
    await page.getByRole("button", { name: "Use again: “Album promo”" }).click();
    const dialog = page.getByRole("alertdialog");
    await dialog
      .getByRole("combobox", { name: "Track, EP or album" })
      .selectOption({ label: "Harbour Lights EP" });
    await dialog.getByRole("button", { name: "Continue" }).click();
    await dialog.getByRole("button", { name: "Yes, make the copy" }).click();
    await expect(page.getByRole("heading", { name: "Album promo (copy)" })).toBeVisible();
    const mara = await openMessage(page, "Mara Example · Email");
    await expect(mara).toContainText("Harbour Lights EP for Mara");
    await expect(page.getByRole("button", { name: "Approve 2 messages" })).toBeVisible();
  });
});
