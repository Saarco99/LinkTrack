import { expect, test, type Page } from "@playwright/test";
import { Pool } from "pg";
import { E2E_DATABASE_URL } from "./config";
import { query } from "./support/campaign-message";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { seedSentDashboard } from "./support/sent";

test.skip(
  !canReachDatabase || !!process.env.E2E_EXTERNAL_BASE_URL,
  "needs the suite's isolated database to verify first-send progress",
);

test("the first-track guide has one next step and hides after the first sent message", async ({
  page,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });

  const guide = page.getByRole("region", { name: "Send your first track" });
  const nextStep = guide.locator('li[aria-current="step"]');
  await expect(guide).toBeVisible();
  await expect(guide.getByText("0 of 5 steps done")).toBeVisible();
  await expect(nextStep).toHaveCount(1);
  await expect(nextStep.getByRole("link", { name: "Add track" })).toHaveAttribute(
    "href",
    "/tracks/new",
  );
  await expect(guide.getByRole("link", { name: "Connect email" })).toHaveAttribute(
    "href",
    "/settings/email",
  );
  await expect(guide.getByRole("link", { name: "Add a person" })).toHaveAttribute(
    "href",
    "/contacts/new",
  );
  // A message needs a track first, so these two say so instead of opening a dead end.
  await expect(guide.getByRole("link", { name: /Write message|Review and send/ })).toHaveCount(0);
  await expect(guide.getByText("First: Upload a track")).toHaveCount(2);
  // Nothing was counted yet, so there are no dates or squares to pick.
  await expect(page.getByRole("list", { name: "Your numbers" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Choose numbers/ })).toHaveCount(0);

  // A track without audio keeps the first step open, and leads to the audio.
  await query(`insert into track (workspace_id, title) values ($1, 'Silent Tide')`, [workspaceId]);
  await page.reload();
  await expect(nextStep.getByRole("link", { name: "Add audio" })).toHaveAttribute(
    "href",
    "/tracks",
  );
  await expect(guide.getByText("First: Add the audio to your track")).toHaveCount(2);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("heading", { name: "Send your first track" }).scrollIntoViewIfNeeded();
  await expect(page.getByRole("link", { name: "Add audio" })).toBeVisible();

  await seedSentDashboard(workspaceId);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Send your first track" })).toHaveCount(0);
});

const square = (page: Page, label: string) =>
  page.getByRole("list", { name: "Your numbers" }).getByRole("listitem").filter({ hasText: label });

/** Everything the fixture did happened today; this moves it back in time. */
async function moveActivityBack(workspaceId: string, days: number): Promise<void> {
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    for (const [table, column] of [
      ["message", "sent_at"],
      ["listen_event", "created_at"],
      ["reply", "received_at"],
    ]) {
      await pool.query(
        `update ${table} set ${column} = ${column} - make_interval(days => $2) where workspace_id = $1`,
        [workspaceId, days],
      );
    }
  } finally {
    await pool.end();
  }
}

test("the artist picks the dates and the squares, and both are remembered", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await seedSentDashboard(workspaceId);
  await moveActivityBack(workspaceId, 20);
  await page.reload();
  const listened = square(page, "played it");
  const showing = page.getByLabel("Showing");
  await expect(listened).toContainText("1");
  await expect(listened).toContainText("All time");
  await expect(square(page, "your approval")).toContainText("Now");

  await showing.selectOption("Last 7 days");
  await expect(listened).toContainText("0");
  await expect(listened).toContainText("Last 7 days");
  // What there is now has no dates.
  await expect(square(page, "your approval")).toContainText("Now");
  await showing.selectOption("Last 30 days");
  await expect(listened).toContainText("1");
  await page.reload();
  await expect(showing).toHaveValue("30d");
  await expect(listened).toContainText("Last 30 days");

  await showing.selectOption("All time");
  await expect(listened).toContainText("1");

  // Your own dates, and what happens when they are the wrong way round.
  const day = (ago: number) =>
    new Date(Date.now() - ago * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  await showing.selectOption("Your own dates");
  await page.getByLabel("From", { exact: true }).fill(day(5));
  await page.getByLabel(/^To/).fill(day(25));
  await page.getByRole("button", { name: "Show these dates" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("not before it");
  await expect(listened).toContainText("All time");
  await page.getByLabel("From", { exact: true }).fill(day(25));
  await page.getByLabel(/^To/).fill(day(15));
  await page.getByRole("button", { name: "Show these dates" }).click();
  await expect(listened).toContainText(" to ");
  await expect(listened).toContainText("1");

  // Another square; one that already shows changes places instead.
  await page.getByRole("button", { name: "Choose numbers" }).click();
  await page.getByLabel("Box 1").selectOption("Downloads");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(square(page, "downloaded")).toContainText("1");
  await page.getByLabel("Box 2").focus();
  await page.getByLabel("Box 1").selectOption("Played");
  await expect(page.getByLabel("Box 2")).toHaveValue("downloaded");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  const squares = page.getByRole("list", { name: "Your numbers" }).getByRole("listitem");
  await expect(squares).toHaveCount(4);
  await expect(squares.nth(0)).toContainText("played it");
  await expect(squares.nth(1)).toContainText("downloaded");
  await page.getByRole("button", { name: "Choose numbers" }).click();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "Back to default" }).click();
  await expect(squares.nth(0)).toContainText("sent");
});

/** The full date on the artist's clock, and how long ago that day began. */
async function today(page: Page): Promise<{ date: string; minutes: number }> {
  return page.evaluate(() => {
    const now = new Date();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return {
      date: new Intl.DateTimeFormat("en", { dateStyle: "long" }).format(now),
      minutes: (now.getTime() - midnight.getTime()) / 60_000,
    };
  });
}

test("Today counts from midnight, and an earlier start from the midnight of its day", async ({
  page,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await seedSentDashboard(workspaceId);
  await page.reload();
  const listened = square(page, "played it");
  const showing = page.getByLabel("Showing");
  const { date, minutes } = await today(page);
  const playedMinutesAgo = (ago: number) =>
    query(
      `update listen_event set created_at = now() - make_interval(secs => $2) where workspace_id = $1`,
      [workspaceId, ago * 60],
    );

  // A minute after midnight is today, a minute before it is not.
  await playedMinutesAgo(Math.max(minutes - 1, 0));
  await showing.selectOption(`Today, ${date}`);
  await expect(listened).toContainText(`Today, ${date}`);
  await expect(listened).toContainText("1");
  await playedMinutesAgo(minutes + 1);
  await page.reload();
  await expect(showing).toHaveValue("today");
  await expect(listened).toContainText(`Today, ${date}`);
  await expect(listened).toContainText("0");
  await expect(page.getByRole("option", { name: /^Since/ })).toHaveCount(0);

  // Someone who pressed "Start from today" when Home had that button keeps their start.
  await playedMinutesAgo(Math.max(minutes - 1, 0));
  await query(
    `update member_preference set home_period = 'since', home_since = now() where workspace_id = $1`,
    [workspaceId],
  );
  await page.reload();
  await expect(listened).toContainText(`Since ${date}`);
  await expect(listened).not.toContainText(":");
  await expect(listened).toContainText("1");
  await showing.selectOption("All time");
  await expect(listened).toContainText("All time");
  await showing.selectOption(`Since ${date}`);
  await expect(listened).toContainText(`Since ${date}`);

  // On the narrowest phone the long date stays inside the screen.
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      ),
      `${width}: nothing sticks out`,
    ).toBe(true);
  }
});

test("the two dates and their button never touch on a phone", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await seedSentDashboard(workspaceId);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.getByLabel("Showing").selectOption("Your own dates");
  const from = page.getByLabel("From", { exact: true });
  const parts = [
    from,
    page.getByLabel(/^To/),
    page.getByRole("button", { name: "Show these dates" }),
  ];
  // Safari on an iPhone gives a date field with its usual look a width of its own.
  await expect(from).toHaveCSS("appearance", "none");
  for (const date of ["", "2026-12-28"]) {
    await from.fill(date);
    for (const width of [320, 375, 390, 430]) {
      await page.setViewportSize({ width, height: 844 });
      const boxes = await Promise.all(parts.map((part) => part.boundingBox()));
      // Beside each other they stand on one line, also when a label takes two.
      if (width >= 390) expect(boxes[0]?.y, `${width}: on one line`).toBe(boxes[1]?.y);
      for (const [index, box] of boxes.entries()) {
        if (!box) throw new Error("a part is not on the page");
        expect(box.x + box.width, `${width}: inside the screen`).toBeLessThanOrEqual(width);
        for (const other of boxes.slice(index + 1)) {
          if (!other) throw new Error("a part is not on the page");
          const apart = box.x + box.width < other.x || box.y + box.height < other.y;
          expect(apart, `${width}: part ${index + 1} touches the next`).toBe(true);
        }
      }
    }
  }
});

test("a save that fails says so, and the controls always match the squares", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await seedSentDashboard(workspaceId);
  await page.reload();
  const showing = page.getByLabel("Showing");
  const sent = square(page, "sent");

  // No connection: the page stays, with the period that is really saved.
  const isSave = (url: URL) => url.pathname === "/dashboard";
  await page.route(isSave, (route) =>
    route.request().method() === "POST" ? route.abort() : route.fallback(),
  );
  await showing.selectOption("Last 7 days");
  await expect(page.getByRole("main").getByRole("alert")).toContainText("could not be saved");
  await expect(showing).toHaveValue("all");
  await expect(sent).toContainText("All time");
  await page.unroute(isSave);

  // Two quick picks, and only the first is lost: slowly, so the second is picked before that.
  let first = true;
  await page.route(isSave, async (route) => {
    if (route.request().method() !== "POST" || !first) return route.fallback();
    first = false;
    await new Promise((resolve) => setTimeout(resolve, 700));
    return route.abort();
  });
  await showing.selectOption("Last 7 days");
  await showing.selectOption("Last 30 days");
  await expect(sent).toContainText("Last 30 days");
  await expect(showing).toHaveValue("30d");
  await page.unroute(isSave);

  // Arrow keys can pass other options on the way: only the last one counts.
  await page.getByRole("button", { name: "Choose numbers" }).click();
  const firstSquare = page.getByLabel("Box 1");
  await firstSquare.focus();
  for (const option of ["Opened", "Played", "Feedback"]) await firstSquare.selectOption(option);
  await expect(page.getByLabel("Box 2")).toHaveValue("played");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(square(page, "feedback")).toBeVisible();

  // Another tab changes a square; opening the editor here shows the new one after a refresh.
  await page.getByRole("button", { name: "Close" }).click();
  const other = await page.context().newPage();
  await other.goto("/dashboard");
  await other.getByRole("button", { name: "Choose numbers" }).click();
  await other.getByLabel("Box 4").selectOption("Tracks");
  await other.getByRole("button", { name: "Save", exact: true }).click();
  // The seeded artist has one track.
  await expect(square(other, "track")).toBeVisible();
  await other.close();
  await showing.selectOption("This year");
  await expect(square(page, "track")).toBeVisible();
  await page.getByRole("button", { name: "Choose numbers" }).click();
  await expect(page.getByLabel("Box 4")).toHaveValue("tracks");
});
