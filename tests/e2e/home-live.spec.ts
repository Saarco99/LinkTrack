import { expect, test } from "@playwright/test";
import { query } from "./support/campaign-message";
import { seedListenLinkForTrack } from "./support/listening";
import { setInFront } from "./support/looks";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { seedSentDashboard } from "./support/sent";

test.skip(
  !canReachDatabase || !!process.env.E2E_EXTERNAL_BASE_URL,
  "needs the suite's isolated database for a track and its private link",
);

/** An open page asks every 15 seconds. */
const ARRIVES = { timeout: 25_000 };

test("Home shows what somebody else does while it is open, and asks nothing when nobody looks", async ({
  page: artist,
  browser,
}) => {
  test.setTimeout(120_000);
  const { workspaceId } = await signInAsNewMember(artist, { ownWorkspace: true });
  await seedSentDashboard(workspaceId);
  const [track] = await query<{ id: string }>(
    "insert into track (workspace_id, title) values ($1, 'Silent Tide') returning id",
    [workspaceId],
  );
  const { token, linkId } = await seedListenLinkForTrack(workspaceId, track!.id);
  await query(
    `insert into message (workspace_id, campaign_recipient_id, state, sent_at)
     select workspace_id, campaign_recipient_id, 'sent', now() from listen_link where id = $1`,
    [linkId],
  );
  await artist.goto("/dashboard");
  const numbers = artist.getByRole("list", { name: "Your numbers" });
  await artist.getByRole("button", { name: "Choose numbers" }).click();
  await artist.getByLabel("Box 1").selectOption("Opened");
  await artist.getByRole("button", { name: "Save", exact: true }).click();
  const opened = numbers.getByRole("listitem").filter({ hasText: "opened their link" });
  await expect(opened).toContainText("1");
  const activity = artist
    .getByRole("region", { name: "Latest activity" })
    .getByRole("listitem")
    .filter({ hasText: "Silent Tide" });
  await expect(activity).toHaveCount(0);

  let loads = 0;
  artist.on("load", () => (loads += 1));
  const listener = await browser.newPage();
  await listener.goto(`/l/${token}`);
  await expect(activity.filter({ hasText: "opened" })).toBeVisible(ARRIVES);
  await expect(opened).toContainText("2");

  // Behind another window it asks nothing, and at once when somebody comes back.
  let questions = 0;
  artist.on("request", (request) => {
    if (request.url().endsWith("/dashboard/state")) questions += 1;
  });
  await setInFront(artist, false);
  questions = 0;
  await listener.getByRole("button", { name: "I'll play it" }).click();
  await expect(listener.getByText("Thanks, the artist will see your answer.")).toBeVisible();
  await artist.waitForTimeout(17_000);
  expect(questions).toBe(0);
  await expect(activity).toHaveCount(1);
  await setInFront(artist, true);
  await expect(activity).toHaveCount(2, { timeout: 5_000 });
  expect(loads).toBe(0);
  await listener.close();
});
