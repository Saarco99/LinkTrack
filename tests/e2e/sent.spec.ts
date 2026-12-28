import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import { E2E_DATABASE_URL } from "./config";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { seedSentDashboard, seedSoundCloudPress } from "./support/sent";
import { disclosure } from "./support/disclosure";

test.skip(
  !canReachDatabase || !!process.env.E2E_EXTERNAL_BASE_URL,
  "needs the suite's isolated database to seed sent-message outcomes",
);

test("Sent shows campaign results, filters, failure actions and contact activity", async ({
  page,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await seedSentDashboard(workspaceId);

  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "Latest activity" })).toBeVisible();
  await expect(page.getByRole("link", { name: "View Sent" })).toBeVisible();

  await page.goto("/sent");
  await expect(page.getByRole("heading", { name: "Sent", exact: true })).toBeVisible();
  const squares = page.getByRole("list", { name: "Your numbers" });
  await expect(squares.getByRole("listitem").filter({ hasText: "Sent · 7 days" })).toContainText(
    "2",
  );
  await expect(page.getByText("Opened the link").last()).toBeVisible();
  await page.getByLabel("Campaign").selectOption({ label: "Night Drive promo" });
  await page.getByLabel("Track").selectOption({ label: "Night Drive" });
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByRole("article")).toHaveCount(3);

  const mara = page.getByRole("article").filter({ hasText: "Mara Example" });
  await expect(mara).toContainText("Night Drive");
  await expect(mara).toContainText("4/5");
  await expect(mara).toContainText("Love it, playing it Saturday!");
  await expect(mara.getByText("How much they heard")).toBeVisible();
  await expect(mara.getByText("To the end")).toBeVisible();
  await expect(mara.getByText("Downloads")).toBeVisible();
  // No listening link that allows downloads: no count that could only be 0.
  const ines = page.getByRole("article").filter({ hasText: "Ines Example" });
  await expect(ines.getByText("Opened the link")).toBeVisible();
  await expect(ines.getByText("Downloads")).toHaveCount(0);
  // Never opened: no "0%", which would read as if they had listened.
  await expect(ines.getByText("0%", { exact: true })).toHaveCount(0);
  await mara.getByRole("link", { name: "Mara Example" }).click();
  // What happened last is readable at once; every step is behind Activity,
  // which opens and closes from the keyboard.
  const history = page.getByRole("region", { name: "History" });
  await expect(history.getByText("Latest from them")).toBeVisible();
  const opened = history.getByRole("listitem").getByText("Opened the private link");
  await expect(opened).toBeHidden();
  const activity = disclosure(page, "Activity").locator("summary");
  await activity.focus();
  await page.keyboard.press("Enter");
  await expect(opened).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(opened).toBeHidden();
  await page.goto("/sent");

  await page.getByLabel("Result").selectOption("not_opened");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(page.getByRole("article")).toContainText("Ines Example");

  await page.getByLabel("Result").selectOption("played");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(page.getByRole("article")).toContainText("Mara Example");

  await page.getByLabel("State").selectOption("failed");
  await page.getByLabel("Result").selectOption("");
  await page.getByRole("button", { name: "Apply" }).click();
  const failed = page.getByRole("article");
  await expect(failed).toHaveCount(1);
  await expect(failed).toContainText("Failed");
  await expect(failed).toContainText("connection broke while this email was going out");
  await expect(failed.getByRole("button", { name: "It’s in my Sent folder" })).toBeVisible();
  await expect(failed.getByRole("button", { name: "Back to draft" })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/sent");
  await expect(page.getByRole("heading", { name: "Sent", exact: true })).toBeVisible();
  // On a phone the filters fold behind one button, so the list comes first.
  const filterButton = page.getByRole("button", { name: "Filter", exact: true });
  await expect(filterButton).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByLabel("Result")).toBeHidden();
  await expect(page.getByRole("article")).toHaveCount(3);
  await page.screenshot({ path: test.info().outputPath("sent-phone-closed.png") });
  await filterButton.click();
  await expect(filterButton).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByLabel("State")).toBeFocused();
  await page.screenshot({ path: test.info().outputPath("sent-phone-open.png") });
  await page.keyboard.press("Escape");
  await expect(filterButton).toHaveAttribute("aria-expanded", "false");
  await expect(filterButton).toBeFocused();
  await expect(page.getByLabel("Result")).toBeHidden();
  await page.keyboard.press("Enter");
  await page.getByLabel("Result").selectOption("played");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByRole("article")).toHaveCount(1);
  const activeButton = page.getByRole("button", { name: "Filter, 1 on" });
  await expect(activeButton.locator("[aria-hidden=true]")).toHaveText("Filter · 1");
  await expect(activeButton).toHaveAttribute("aria-expanded", "false");
  await activeButton.click();
  await page.getByRole("link", { name: "Clear filters" }).click();
  await expect(page.getByRole("article")).toHaveCount(3);
  await expect(page.getByRole("button", { name: "Filter", exact: true })).toBeVisible();
  // The card's track and campaign line keeps its width: the badge and date
  // wrap below it rather than squeezing it to one word per line.
  const cardLine = page
    .getByRole("article")
    .filter({ hasText: "Mara Example" })
    .getByRole("paragraph")
    .filter({ hasText: "Night Drive promo" });
  expect((await cardLine.boundingBox())?.width).toBeGreaterThan(180);
  // The phone header's logo tile paints from a gradient that is not inside
  // the hidden desktop sidebar.
  const tilePaints = await page
    .getByRole("banner")
    .locator('svg rect[fill^="url("]')
    .first()
    .evaluate((rect) => {
      const id = /url\(#(.+)\)/.exec(rect.getAttribute("fill") ?? "")?.[1];
      const gradient = id ? document.getElementById(id) : null;
      return gradient?.closest("svg")?.checkVisibility() === true;
    });
  expect(tilePaints).toBe(true);
  await page.screenshot({ path: test.info().outputPath("sent-phone.png") });
});

test("a download and a comment show next to the label", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await seedSentDashboard(workspaceId);
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    await pool.query(
      `update listen_link set max_depth_percent = 7, completed_at = null where workspace_id = $1`,
      [workspaceId],
    );
  } finally {
    await pool.end();
  }
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/sent");
  const badges = (name: string) =>
    page.getByRole("article").filter({ hasText: name }).locator("header [data-slot=badge]");
  await expect(badges("Mara Example")).toHaveText(["Replied", "Downloaded", "Commented"]);
  await expect(badges("Ines Example")).toHaveText(["Sent"]);
  const mara = page.getByRole("article").filter({ hasText: "Mara Example" });
  await expect(mara.getByText("7%", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await mara.scrollIntoViewIfNeeded();
  await mara.screenshot({ path: test.info().outputPath("sent-tags-320.png") });

  // The comment leads to all of it on the campaign's page, also from a follow-up.
  const followUp = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    await followUp.query(
      `insert into message (workspace_id, campaign_recipient_id, kind, subject, body, state, sent_at)
       select m.workspace_id, r.id, 'follow_up', m.subject, m.body, 'sent', now()
       from message m join campaign_recipient r on r.id = m.campaign_recipient_id
       join contact c on c.id = r.contact_id
       where m.workspace_id = $1 and c.name = 'Mara Example'`,
      [workspaceId],
    );
  } finally {
    await followUp.end();
  }
  await page.goto("/sent?result=played");
  await expect(mara).toHaveCount(1);
  await mara.getByRole("link", { name: "The second drop is perfect." }).click();
  await expect(page).toHaveURL(/\/review#words-/);
  const said = page.getByRole("listitem").filter({ hasText: "The second drop is perfect." });
  await expect(said).toContainText("Mara Example");
  await expect(said).toBeInViewport();
});

test("a sent message says what the person did with it", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await seedSentDashboard(workspaceId);
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  const label = (name: string) =>
    page.getByRole("article").filter({ hasText: name }).locator("header [data-slot=badge]").first();
  try {
    await page.goto("/sent");
    await expect(label("Mara Example")).toHaveText("Replied");
    await expect(label("Ines Example")).toHaveText("Sent");

    await pool.query("delete from reply where workspace_id = $1", [workspaceId]);
    await page.reload();
    await expect(label("Mara Example")).toHaveText("Played");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: test.info().outputPath("sent-labels-phone.png") });

    // The campaign's own page uses the same word.
    await page
      .getByRole("article")
      .filter({ hasText: "Mara Example" })
      .getByRole("link", { name: "Night Drive promo" })
      .click();
    const row = page.getByRole("listitem").filter({ hasText: "Mara Example" });
    await expect(row.locator("[data-slot=badge]").first()).toHaveText("Played");

    await pool.query("update listen_link set plays = 0 where workspace_id = $1", [workspaceId]);
    await page.goto("/sent");
    await expect(label("Mara Example")).toHaveText("Opened");
  } finally {
    await pool.end();
  }
});

test("Sent squares follow the filters and each member chooses and orders them", async ({
  page,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await seedSentDashboard(workspaceId);
  await seedSoundCloudPress(workspaceId);

  await page.goto("/sent");
  const filters = page.getByRole("form", { name: "Filter messages" });
  const overview = page.getByRole("region", { name: "Overview" });
  const squares = page.getByRole("list", { name: "Your numbers" });
  const square = (label: string) =>
    squares.getByRole("listitem").filter({ has: page.getByText(label, { exact: true }) });
  const labels = squares.locator(":scope > li > span:first-child");

  await expect(overview).toContainText("Counting all your messages.");
  // The filters come first, then the squares they change.
  const filtersBox = await filters.boundingBox();
  const overviewBox = await overview.boundingBox();
  expect(filtersBox && overviewBox && filtersBox.y < overviewBox.y).toBe(true);
  await expect(square("Played")).toContainText("1");
  await expect(square("Played")).toContainText("33% of 3 people reached");
  await expect(square("Opened the link")).toContainText("2");
  await expect(square("Went to SoundCloud")).toHaveCount(0);

  await filters.getByLabel("Result").selectOption("played");
  await filters.getByRole("button", { name: "Apply" }).click();
  await expect(overview.getByText("Filtered", { exact: true })).toBeVisible();
  await expect(overview).toContainText("Counting only the messages that match these filters.");
  await expect(square("Played")).toContainText("100% of 1 person reached");
  await expect(square("Emails left today")).toContainText("filters don’t apply");

  await filters.getByLabel("Result").selectOption("");
  await filters.getByLabel("State").selectOption("failed");
  await filters.getByRole("button", { name: "Apply" }).click();
  await expect(square("Played")).toContainText("Nobody reached yet");

  await page.goto("/sent");
  await overview.getByText("Choose numbers").click();
  await page.getByRole("checkbox", { name: "Went to SoundCloud" }).check();
  await page.getByRole("checkbox", { name: "Downloaded" }).check();
  await page.getByRole("checkbox", { name: "Sent · 30 days" }).uncheck();
  // Ordering works from the keyboard: focus stays on the arrow as the row moves.
  const moveUp = page.getByRole("button", { name: "Move Went to SoundCloud up" });
  await moveUp.focus();
  for (let step = 0; step < 7; step += 1) await page.keyboard.press("Enter");
  await expect(moveUp).toBeFocused();
  await expect(overview.getByText("Went to SoundCloud is now number 4.")).toBeAttached();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(overview.getByRole("status")).toHaveText("Saved.");

  await page.reload();
  // Ticked squares keep their place in the list: Downloaded comes last.
  await expect(labels).toHaveText([
    "Sent · 7 days",
    "Opened the link",
    "Went to SoundCloud",
    "Played",
    "Listened to the end",
    "Gave feedback",
    "Replied",
    "Emails left today",
    "Downloaded",
  ]);
  await expect(square("Went to SoundCloud")).toContainText("1");
  await expect(square("Went to SoundCloud")).toContainText("Not counted as a play");
  // Pressing the SoundCloud link is never a play.
  await expect(square("Played")).toContainText("1");

  await page.setViewportSize({ width: 390, height: 844 });
  await overview.getByText("Choose numbers").click();
  await expect(page.getByRole("button", { name: "Move Played down" })).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "Back to default" }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(overview.getByRole("status")).toHaveText("Saved.");
  await page.reload();
  await expect(labels).toHaveText([
    "Sent · 7 days",
    "Sent · 30 days",
    "Opened the link",
    "Played",
    "Listened to the end",
    "Gave feedback",
    "Replied",
    "Emails left today",
  ]);
});

test("Sent shows the last campaign with one press, and shows every campaign with another", async ({
  page,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await page.setViewportSize({ width: 390, height: 844 });
  // Nothing went out yet: no shortcut.
  await page.goto("/sent");
  const shortcut = page.getByRole("link", { name: /^Show only:/ });
  await expect(page.getByText("Nothing sent yet.")).toBeVisible();
  await expect(
    page.getByRole("main").getByRole("link", { name: "Start a campaign" }),
  ).toHaveAttribute("href", "/campaigns/new");
  await expect(shortcut).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Overview" })).toHaveCount(0);
  // A square on Home opens Sent with a filter: the page still says the same.
  await page.goto("/sent?state=sent");
  await expect(page.getByText("Nothing sent yet.")).toBeVisible();
  await expect(page.getByText("No messages match these filters.")).toHaveCount(0);

  await seedSentDashboard(workspaceId);
  await page.goto("/sent?result=played");
  await expect(shortcut).toHaveText("Show only: Night Drive promo");
  await shortcut.click();
  await expect(page).toHaveURL(/\/sent\?campaign=[0-9a-f-]{36}&result=played$/);
  await expect(page.getByRole("button", { name: "Filter, 2 on" })).toBeVisible();
  await expect(shortcut).toHaveAccessibleName(
    /Only this campaign is shown\. Press to show every campaign\./,
  );
  await expect(page.getByRole("article")).toHaveCount(1);
  const folder = process.env.E2E_SHOTS;
  if (folder) await page.screenshot({ path: `${folder}/sent-last-campaign-phone.png` });

  await shortcut.click();
  await expect(page).toHaveURL(/\/sent\?result=played$/);
  await expect(page.getByRole("button", { name: "Filter, 1 on" })).toBeVisible();
});
