import { expect, test, type Page } from "@playwright/test";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { seedTracks, shot } from "./support/releases";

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
  await page.getByRole("link", { name: "Releases" }).click();
  await expect(page.getByText("No releases yet.")).toBeVisible();
  await page.getByRole("link", { name: "New release" }).click();

  // One track and no title is not a release yet.
  await addToRelease(page, "Night Drive");
  await page.getByRole("button", { name: "Create release" }).click();
  await expect(page.getByText("This field is required.")).toBeVisible();
  await expect(page.getByText("Add at least 2 tracks.")).toBeVisible();
  await shot(page, "01-new-release-error");

  await page.getByLabel("Release title").fill("Harbour Lights EP");
  await addToRelease(page, "Slow Tide");
  await addToRelease(page, "Glass Harbour");
  await expect(page.getByText("All your tracks are on this release.")).toBeVisible();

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

  await page.getByRole("button", { name: "Create release" }).click();
  await expect(page).toHaveURL(/\/tracks\/releases\/[0-9a-f-]{36}\?created=1$/);
  await expect(page.getByRole("heading", { level: 1, name: "Harbour Lights EP" })).toBeVisible();
  await expect(page.getByText("Your release is saved.")).toBeVisible();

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

  await page.getByRole("link", { name: "Releases" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Harbour Lights EP" })).toContainText(
    "2 tracks",
  );
  await shot(page, "03-releases");
  await page.getByRole("link", { name: "Harbour Lights EP" }).click();
  await page.getByRole("button", { name: "Archive release" }).click();
  await expect(page.getByText("This release is archived.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Start a campaign" })).toHaveCount(0);
  await page.getByRole("button", { name: "Restore release" }).click();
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
