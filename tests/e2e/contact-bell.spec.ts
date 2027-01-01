import { expect, test, type Page } from "@playwright/test";
import { query, seedCampaign } from "./support/campaign-message";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { fitsSmallPhone, PHONE, shoot } from "./support/screens";
import { seedSentDashboard } from "./support/sent";

test.skip(
  !canReachDatabase,
  "set E2E_DATABASE_URL and E2E_AUTH_SECRET to the external instance's database and secret",
);
test.use({ viewport: PHONE });

// What a bell tells, and when, is in src/server/services/phone-news.int.test.ts.
// Fictional people and example.com addresses only (CLAUDE.md §9).

const OFF_EVERYWHERE = "Notifications are off on all your devices, so you hear nothing yet.";

async function addContact(workspaceId: string, name: string): Promise<string> {
  const email = `${name.toLowerCase().replace(/\W+/g, "-")}@example.com`;
  const [row] = await query<{ id: string }>(
    `insert into contact (workspace_id, name, email, email_normalized)
     values ($1, $2, $3, $3) returning id`,
    [workspaceId, name, email],
  );
  return row!.id;
}
const withBell = async (workspaceId: string) =>
  (
    await query<{ name: string }>(
      "select name from contact where workspace_id = $1 and bell_since is not null order by name",
      [workspaceId],
    )
  ).map(({ name }) => name);
const bellOf = (page: Page, name: string) =>
  page.getByRole("button", { name: `Tell me when ${name} listens`, exact: true });

test("a contact's page has a bell, for the keyboard too, and says that no device hears it", async ({
  page,
}) => {
  const { workspaceId, userId } = await signInAsNewMember(page, { ownWorkspace: true });
  const contactId = await addContact(workspaceId, "Mara Example");
  await page.goto(`/contacts/${contactId}`);
  const bell = page.getByRole("button", { name: "Tell me when they listen", exact: true });
  await expect(bell).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByText(OFF_EVERYWHERE)).toHaveCount(0);

  await bell.focus();
  await page.keyboard.press("Enter");
  await expect(bell).toHaveAttribute("aria-pressed", "true");
  await expect(bell).toBeFocused();
  await expect(page.getByText(OFF_EVERYWHERE)).toBeVisible();
  await expect.poll(() => withBell(workspaceId)).toEqual(["Mara Example"]);
  await shoot(page, "contact-bell");
  await fitsSmallPhone(page, "contact-bell");

  await page.getByRole("link", { name: "Turn them on" }).click();
  await expect(page).toHaveURL(/\/settings\/profile#notifications$/);
  await expect(page.getByTestId("notifications")).toBeInViewport();

  // With a phone that has them on, there is nothing to say.
  const [session] = await query<{ id: string }>("select id from session where user_id = $1", [
    userId,
  ]);
  await query(
    `insert into push_device (user_id, session_id, endpoint, p256dh, auth)
     values ($1, $2, $3, 'p', 'a')`,
    [userId, session!.id, `https://web.push.apple.com/${contactId}`],
  );
  await page.goto(`/contacts/${contactId}`);
  await expect(bell).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText(OFF_EVERYWHERE)).toHaveCount(0);
  await bell.click();
  await expect(bell).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => withBell(workspaceId)).toEqual([]);
});

test("people are picked as before, with a bell beside each name", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const campaignId = await seedCampaign(workspaceId, []);
  for (const name of ["Ana Example", "Ben Example", "Maximiliana Longname-Example"]) {
    await addContact(workspaceId, name);
  }
  await page.goto(`/campaigns/${campaignId}/recipients`);
  const ana = page.getByLabel("Ana Example", { exact: true });
  const ben = page.getByLabel("Ben Example", { exact: true });
  await expect(ana).toBeEnabled();
  await ana.check();

  // A bell picks nobody, and who was picked stays picked.
  await bellOf(page, "Ben Example").click();
  await expect(bellOf(page, "Ben Example")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText(OFF_EVERYWHERE)).toBeVisible();
  await expect.poll(() => withBell(workspaceId)).toEqual(["Ben Example"]);
  await expect(ana).toBeChecked();
  await expect(ben).not.toBeChecked();
  await shoot(page, "people-bell");
  await fitsSmallPhone(page, "people-bell");

  // It belongs to the contact: another campaign has it as well.
  await page.getByRole("button", { name: "Next: write the message" }).click();
  await expect(page).toHaveURL(/\/message$/);
  const next = await query<{ id: string }>(
    `insert into campaign (workspace_id, track_id, name, link_expiry_days)
     select workspace_id, track_id, 'Second round', 30 from campaign where id = $1 returning id`,
    [campaignId],
  );
  await page.goto(`/campaigns/${next[0]!.id}/recipients`);
  await expect(bellOf(page, "Ben Example")).toHaveAttribute("aria-pressed", "true");
  await expect(bellOf(page, "Ana Example")).toHaveAttribute("aria-pressed", "false");
});

test("the notification's page is this person's message on Sent, and nothing else", async ({
  page,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await seedSentDashboard(workspaceId);
  const [mara] = await query<{ id: string }>(
    `select m.id from message m
       join campaign_recipient r on r.id = m.campaign_recipient_id
       join contact c on c.id = r.contact_id
      where m.workspace_id = $1 and c.name = 'Mara Example' and m.kind = 'initial'`,
    [workspaceId],
  );
  await page.goto(`/sent?message=${mara!.id}`);
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(page.getByText("The second drop is perfect.")).toBeVisible();
  await expect(
    page.getByText("This is the message that the notification was about."),
  ).toBeVisible();
  await shoot(page, "one-message");
  await fitsSmallPhone(page, "one-message");
  await page.getByRole("link", { name: "Clear filters" }).filter({ visible: true }).first().click();
  await expect(page).toHaveURL(/\/sent$/);
  await expect.poll(() => page.getByRole("article").count()).toBeGreaterThan(1);
});
