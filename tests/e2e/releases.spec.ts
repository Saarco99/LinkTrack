import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { seedContacts } from "./support/contacts";
import { openMessage } from "./support/campaign-review";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { seedRelease, seedReleaseResults, seedSender, seedTracks, shot } from "./support/releases";
import { openDisclosure } from "./support/disclosure";

test.skip(
  !canReachDatabase || !!process.env.E2E_EXTERNAL_BASE_URL,
  "needs the suite's isolated database to seed tracks",
);

async function addToRelease(page: Page, title: string) {
  await page.getByRole("combobox", { name: "Track to add" }).selectOption({ label: title });
  await page.getByRole("button", { name: "Add track" }).click();
}

/** The titles on the release, in order. */
const order = (page: Page) =>
  page
    .getByRole("group", { name: /Tracks in the order they play/ })
    .getByRole("listitem")
    .locator("span.font-medium")
    .allTextContents();

test("make a release, change its order with the keyboard and a finger, and archive it", async ({
  page,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await seedTracks(workspaceId, ["Night Drive", "Slow Tide", "Glass Harbour"]);

  await page.goto("/tracks");
  await page.getByRole("link", { name: "EPs and albums" }).click();
  await expect(page.getByText("No EPs or albums yet.")).toBeVisible();
  await page.getByRole("link", { name: "New EP or album" }).click();

  // One track and no title is not a release yet.
  await addToRelease(page, "Night Drive");
  await page.getByRole("button", { name: "Create EP or album" }).click();
  await expect(page.getByText("This field is required.")).toBeVisible();
  await expect(page.getByText("Add at least 2 tracks.")).toBeVisible();
  await shot(page, "01-new-release-error");

  await page.getByLabel("EP or album title").fill("Harbour Lights EP");
  await addToRelease(page, "Slow Tide");
  await addToRelease(page, "Glass Harbour");
  await expect(page.getByText("All your tracks are on it.")).toBeVisible();

  // The keyboard: the moved track keeps the focus, also at the end of the list.
  const up = page.getByRole("button", { name: "Move Glass Harbour up" });
  await up.focus();
  await page.keyboard.press("Enter");
  await expect(up).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(up).toBeFocused();
  await expect.poll(() => order(page)).toEqual(["Glass Harbour", "Night Drive", "Slow Tide"]);
  await expect(page.getByText("Glass Harbour is now track 1 of 3.")).toBeAttached();
  const down = page.getByRole("button", { name: "Move Glass Harbour down" });
  await down.focus();
  await page.keyboard.press("Space");
  await expect(down).toBeFocused();
  await expect.poll(() => order(page)).toEqual(["Night Drive", "Glass Harbour", "Slow Tide"]);

  await page.getByRole("button", { name: "Create EP or album" }).click();
  await expect(page).toHaveURL(/\/tracks\/releases\/[0-9a-f-]{36}\?created=1$/);
  await expect(page.getByRole("heading", { level: 1, name: "Harbour Lights EP" })).toBeVisible();
  await expect(page.getByText("Your EP or album is saved.")).toBeVisible();

  // Dragging the handle.
  const handles = page.getByTitle("Drag to change the order");
  await handles.nth(2).scrollIntoViewIfNeeded();
  const from = await handles.nth(2).boundingBox();
  const to = await handles.nth(0).boundingBox();
  if (!from || !to) throw new Error("no handle on screen");
  await page.mouse.move(from.x + 10, from.y + 10);
  await page.mouse.down();
  await page.mouse.move(from.x + 10, to.y + 40, { steps: 5 });
  await page.mouse.move(to.x + 10, to.y + 4, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => order(page)).toEqual(["Slow Tide", "Night Drive", "Glass Harbour"]);

  await page.getByRole("button", { name: "Remove Night Drive" }).click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Changes saved.")).toBeVisible();
  await page.reload();
  await expect.poll(() => order(page)).toEqual(["Slow Tide", "Glass Harbour"]);
  await shot(page, "02-release");

  // The tracks themselves are as they were, and free for another release.
  await page.goto("/tracks");
  for (const title of ["Night Drive", "Slow Tide", "Glass Harbour"]) {
    await expect(page.getByRole("link", { name: title })).toBeVisible();
  }

  await page.getByRole("link", { name: "EPs and albums" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Harbour Lights EP" })).toContainText(
    "2 tracks",
  );
  await shot(page, "03-releases");
  await page.getByRole("link", { name: "Harbour Lights EP" }).click();
  await page.getByRole("button", { name: "Archive this EP or album" }).click();
  await expect(page.getByText("This EP or album is archived.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Start a campaign" })).toHaveCount(0);
  await page.getByRole("button", { name: "Restore this EP or album" }).click();
  await expect(page.getByRole("link", { name: "Start a campaign" })).toBeVisible();
});

test("the release editor fits a phone, with buttons a thumb can press", async ({ browser }) => {
  const phone = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  try {
    const { workspaceId } = await signInAsNewMember(phone, { ownWorkspace: true });
    await seedTracks(workspaceId, ["Night Drive", "A Very Long Title For A Song About The Sea"]);
    await phone.goto("/tracks/releases/new");
    await addToRelease(phone, "Night Drive");
    await addToRelease(phone, "A Very Long Title For A Song About The Sea");
    await phone.getByRole("button", { name: /^Move A Very Long.* up$/ }).tap();
    expect((await order(phone))[0]).toContain("A Very Long Title");
    const overflow = await phone.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
    await shot(phone, "04-release-editor-phone");
  } finally {
    await phone.close();
  }
});

test("send a release: pick it, write the message, and see it exactly as it goes out", async ({
  page,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const { releaseId } = await seedRelease(workspaceId, "Harbour Lights EP", [
    "Night Drive",
    "Slow Tide",
  ]);
  await seedSender(workspaceId);
  await seedContacts(workspaceId, [{ name: "Mara Example", email: "mara@example.com" }]);

  await page.goto(`/tracks/releases/${releaseId}`);
  await page.getByRole("link", { name: "Start a campaign" }).click();
  await expect(page.getByRole("combobox", { name: "Track, EP or album" })).toHaveValue(
    `release:${releaseId}`,
  );
  await page.getByLabel("Campaign name").fill("EP promo");
  await shot(page, "05-new-campaign");
  await page.getByRole("button", { name: "Next: pick people" }).click();

  await expect(page.getByRole("term").filter({ hasText: "EP or album:" })).toBeVisible();
  await page.getByRole("checkbox", { name: "Mara Example" }).check();
  await page.getByRole("button", { name: "Next: write the message" }).click();

  // The message has the release's title, and no button for one track's BPM or key.
  await expect(page.getByRole("article")).toContainText("Harbour Lights EP");
  await page.getByRole("button", { name: "More" }).click();
  await expect(page.getByRole("button", { name: "Add Nickname" })).toBeVisible();
  for (const field of ["BPM", "Key", "Best moment", "SoundCloud link"]) {
    await expect(page.getByRole("button", { name: `Add ${field}` })).toHaveCount(0);
  }
  await shot(page, "06-release-message");
  await page.getByRole("button", { name: "Next: review the message" }).click();
  const message = await openMessage(page, "Mara Example");
  await expect(message).toContainText("Harbour Lights EP");
  await expect(message).toContainText("Draft");
  await shot(page, "07-release-review");

  await page.goto("/campaigns");
  await expect(page.getByRole("row").filter({ hasText: "EP promo" })).toContainText("EP or album");
});

test("the results of a release are shown track by track", async ({ page, browser }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const { campaignId, maraId } = await seedReleaseResults(workspaceId);

  await page.goto(`/campaigns/${campaignId}/review`);
  const report = page.getByRole("region", { name: "Campaign results" });
  await expect(report.getByRole("progressbar", { name: "Played" })).toHaveAttribute(
    "aria-valuenow",
    "3",
  );
  // Nobody heard every track to the end.
  await expect(report.getByRole("progressbar", { name: "Listened to the end" })).toHaveAttribute(
    "aria-valuenow",
    "0",
  );
  const tracks = report.getByRole("region", { name: "Track by track" });
  await expect(tracks.getByText("1. Night Drive")).toBeVisible();
  await expect(tracks.getByText("3. Glass Harbour")).toBeVisible();
  await tracks.getByText("Who listened to Night Drive, and where").click();
  await expect(
    tracks.getByText("1 play, listened to the end · will play it · favourite track"),
  ).toBeVisible();
  await expect(tracks.getByText("1 play, heard 50%", { exact: true })).toBeVisible();
  await expect(
    tracks.getByRole("slider", { name: "Listening heat map of Night Drive" }),
  ).toBeVisible();
  await shot(page, "12-release-results");

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    report.getByRole("link", { name: "Download as a spreadsheet" }).click(),
  ]);
  const csv = (await readFile((await download.path()) ?? "", "utf8")).trim().split("\r\n");
  expect(csv).toHaveLength(4);
  expect(csv[0]).toContain('"Night Drive: plays","Night Drive: heard (%)"');
  const mara = csv.find((line) => line.includes("Mara Example"));
  expect(mara).toContain('"EP promo","Harbour Lights EP","Mara Example"');
  expect(mara).toContain('"1","100","Yes","0","Yes","1","50","No","0","Maybe","0","0","No","0",""');
  // The favourite, then the three columns about what she wrote and one for own questions.
  expect(mara).toMatch(/"Night Drive"(,[^,]*){4}$/);

  await page.goto("/sent");
  await expect(page.getByText("5/5 · Will play at least one")).toBeVisible();
  await shot(page, "13-sent");
  await page.goto(`/contacts/${maraId}`);
  const timeline = await openDisclosure(page, "Activity");
  await expect(timeline.getByText("EP promo · Harbour Lights EP: Slow Tide · Email")).toBeVisible();
  await expect(timeline.getByText("Favourite track: Night Drive")).toBeVisible();
  await expect(timeline.getByText("They might play Slow Tide")).toBeVisible();
  await shot(page, "14-contact-timeline");
  await page.goto("/dashboard");
  await expect(page.getByText(/Harbour Lights EP/).first()).toBeVisible();
  await shot(page, "15-home");

  const phone = await browser.newPage({
    viewport: { width: 390, height: 844 },
    storageState: await page.context().storageState(),
  });
  try {
    await phone.goto(`/campaigns/${campaignId}/review`);
    await expect(phone.getByRole("region", { name: "Track by track" })).toBeVisible();
    const overflow = await phone.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
    await shot(phone, "16-release-results-phone");
  } finally {
    await phone.close();
  }
});
