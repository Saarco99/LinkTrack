import { expect, test, type Page } from "@playwright/test";
import { query, seedCampaign } from "./support/campaign-message";
import { openMessage } from "./support/campaign-review";
import { closeSettings, openSettings } from "./support/campaign-settings";
import { canReachDatabase, signInAsNewMember } from "./support/member";

test.skip(
  !canReachDatabase,
  "set E2E_DATABASE_URL and E2E_AUTH_SECRET to the external instance's database and secret",
);

// Fictional people and example.com addresses only (CLAUDE.md §9). Campaigns
// are written directly; this spec is about the way through them, and sends nothing.

const SMALL_PHONE = { width: 360, height: 740 };
const DESKTOP = { width: 1280, height: 900 };

/** Set E2E_SHOTS to a folder to keep a picture of each screen at both sizes. */
async function shot(page: Page, name: string): Promise<void> {
  const folder = process.env.E2E_SHOTS;
  if (!folder) return;
  for (const [size, viewport] of [
    ["phone", SMALL_PHONE],
    ["desktop", DESKTOP],
  ] as const) {
    await page.setViewportSize(viewport);
    // Buttons ease into their new width.
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${folder}/${name}-${size}.png` });
  }
}

async function addContacts(workspaceId: string, people: readonly [string, string][]) {
  for (const [name, tag] of people) {
    await query(
      `insert into contact (workspace_id, name, email, email_normalized, tags)
       values ($1, $2, $3, $3, array[$4])`,
      [workspaceId, name, `${name.split(" ")[0]?.toLowerCase()}@example.com`, tag],
    );
  }
}

/** The main button's place on the screen, which must not change between steps. */
async function buttonPlace(page: Page, name: RegExp) {
  const box = await page.getByRole("button", { name }).boundingBox();
  if (!box) throw new Error("the main button is not on the screen");
  return { x: Math.round(box.x), bottom: Math.round(box.y + box.height) };
}

test("the steps lead on, and the main button stays in one place", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await seedCampaign(workspaceId, []);
  await addContacts(workspaceId, [
    ["Mara Example", "djs"],
    ["Ines Example", "djs"],
    ["Theo Example", "labels"],
    ["Luca Example", "labels"],
  ]);
  await page.setViewportSize(SMALL_PHONE);

  await page.goto("/campaigns/new");
  const steps = page.getByRole("navigation", { name: "Campaign steps" });
  await expect(steps.locator("[aria-current=step]")).toContainText("Details");
  const place = await buttonPlace(page, /^Next: pick people$/);

  // The field that needs a change is brought into view, out of the folded settings.
  const days = page.getByLabel("Link works for (days)");
  await openSettings(page);
  await days.fill("0");
  await closeSettings(page);
  await expect(days).toBeHidden();
  await page.getByRole("button", { name: "Next: pick people" }).click();
  await expect(days).toBeFocused();
  await shot(page, "01-details-error");
  await page.setViewportSize(SMALL_PHONE);
  await days.fill("30");
  await page.getByLabel("Campaign name").fill("Summer promo");
  await page.getByRole("button", { name: "Next: pick people" }).click();

  // People: nobody picked yet, so there is nowhere to go on to.
  const notice = page.getByRole("status").filter({ hasText: "Saved as a draft." });
  await expect(notice).toBeFocused();
  await expect(page).toHaveURL(/\/recipients$/);
  await expect(steps.getByText("Details, done")).toBeVisible();
  const next = page.getByRole("button", { name: "Next: write the message" });
  await expect(next).toBeDisabled();
  await expect(page.getByText("Pick at least one person first.")).toBeVisible();
  expect(await buttonPlace(page, /^Next: write the message$/)).toEqual(place);

  // Picks from one list stay while another list is open.
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  await page.getByLabel("List", { exact: true }).selectOption("djs");
  await expect(page.getByLabel("Theo Example", { exact: true })).toHaveCount(0);
  await page.getByLabel("Mara Example", { exact: true }).check();
  await page.getByLabel("List", { exact: true }).selectOption("labels");
  await page.getByLabel("Theo Example", { exact: true }).check();
  await expect(page.getByLabel("Mara Example", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "2 picked" })).toBeVisible();
  expect(await buttonPlace(page, /^Next: write the message$/)).toEqual(place);
  await shot(page, "02-people-picked");
  await page.setViewportSize(SMALL_PHONE);

  // Staying adds both and keeps the list that was open.
  await page.getByRole("button", { name: "Add 2 and pick more" }).click();
  await expect(page.getByRole("status").filter({ hasText: "2 messages added." })).toBeFocused();
  await expect(page).toHaveURL(/\/recipients\?tag=labels$/);
  await expect(page.getByRole("heading", { name: "In this campaign (2)" })).toBeVisible();
  await expect(page.getByText("2 messages in this campaign.")).toBeVisible();
  await expect(page.getByRole("button", { name: /pick more$/ })).toHaveCount(0);
  await expect(steps.getByText("People, done")).toBeVisible();
  await shot(page, "03-people-added");
  await page.setViewportSize(SMALL_PHONE);

  // Going on adds what is picked too.
  await page.getByLabel("Luca Example", { exact: true }).check();
  await next.click();
  await expect(page).toHaveURL(/\/message$/);
  await expect(page.getByRole("status").filter({ hasText: "1 message added." })).toBeFocused();
  expect(await buttonPlace(page, /^Next: review 3 messages$/)).toEqual(place);
  await shot(page, "04-message");
  await page.setViewportSize(SMALL_PHONE);

  await page.getByRole("button", { name: "Next: review 3 messages" }).click();
  await expect(page).toHaveURL(/\/review$/);
  await expect(
    page.getByRole("status").filter({ hasText: "Message saved. 3 drafts updated." }),
  ).toBeFocused();
  await expect(steps.getByText("Message, done")).toBeVisible();
  expect(await buttonPlace(page, /^Approve and send 3 messages$/)).toEqual(place);
  await shot(page, "05-review");

  // Nothing was approved on the way here.
  const states = await query<{ state: string }>(
    `select m.state from message m where m.workspace_id = $1`,
    [workspaceId],
  );
  expect(states.map((row) => row.state)).toEqual(["draft", "draft", "draft"]);
  // Reloading does not say again that something was saved.
  await page.reload();
  await expect(page.getByRole("heading", { name: "3 messages" })).toBeVisible();
  await expect(page.getByText("Message saved.")).toHaveCount(0);
});

test("the step bar keeps what was picked and written", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const campaignId = await seedCampaign(workspaceId, [{ name: "Maya Stone" }]);
  await addContacts(workspaceId, [["Theo Example", "labels"]]);
  const steps = page.getByRole("navigation", { name: "Campaign steps" });

  await page.goto(`/campaigns/${campaignId}/recipients`);
  await page.getByLabel("Theo Example", { exact: true }).check();
  await steps.getByRole("link", { name: "Message" }).click();
  await expect(page.getByRole("status").filter({ hasText: "1 message added." })).toBeVisible();

  const subject = page.getByRole("textbox", { name: "Subject" });
  await subject.fill("For {{first_name}}");
  await steps.getByRole("link", { name: "Review" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Message saved." })).toBeVisible();
  await expect(page.getByRole("article", { name: "Maya Stone" })).toContainText("For Maya");

  // An edit on the review step is saved before another step opens, too.
  const maya = await openMessage(page, "Maya Stone");
  await maya.getByText("Edit this message").click();
  await maya.getByRole("textbox", { name: "Message" }).fill("Only for Maya:\n{{listen_link}}");
  await steps.getByRole("link", { name: "People" }).click();
  await expect(page).toHaveURL(/\/recipients$/);
  await steps.getByRole("link", { name: "Review" }).click();
  const saved = await openMessage(page, "Maya Stone");
  await expect(saved.getByTestId("message-preview")).toContainText("Only for Maya:");

  // Text with a problem cannot be saved, so the artist decides.
  await steps.getByRole("link", { name: "Message" }).click();
  await subject.fill("For {{nope}}");
  await steps.getByRole("link", { name: "People" }).click();
  const leave = page.getByRole("alertdialog", { name: "Leave without saving?" });
  await leave.getByRole("button", { name: "Stay here" }).click();
  await expect(subject).toHaveText("For {{nope}}");
  await steps.getByRole("link", { name: "People" }).click();
  await leave.getByRole("button", { name: "Leave without saving" }).click();
  await expect(page).toHaveURL(/\/recipients$/);
});

test("a typed message is never lost without a question", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const campaignId = await seedCampaign(workspaceId, [{ name: "Maya Stone" }]);
  const subject = page.getByRole("textbox", { name: "Subject" });
  const leave = page.getByRole("alertdialog", { name: "Leave without saving?" });
  const putBack = page.getByText("This is the text you had not saved yet.");

  // Every link out of the step asks, not only the step bar.
  await page.goto(`/campaigns/${campaignId}/message`);
  // The server's page has empty fields: the opening text says the page is ready.
  await expect(subject).toHaveText(/\S/);
  const opening = (await subject.textContent()) ?? "";
  await subject.fill("Made for your set");
  await page.getByRole("link", { name: "Contacts" }).first().click();
  await leave.getByRole("button", { name: "Stay here" }).click();
  await expect(subject).toHaveText("Made for your set");
  await page.getByRole("link", { name: "← All campaigns" }).click();
  await expect(leave).toBeVisible();
  await leave.getByRole("button", { name: "Stay here" }).click();

  // The browser's own ways out: it asks, and the text is there again after.
  page.once("dialog", (dialog) => void dialog.accept());
  await page.reload();
  await expect(subject).toHaveText("Made for your set");
  await expect(putBack).toBeVisible();

  await page.getByRole("button", { name: /^(Use the saved message|Start over)$/ }).click();
  await expect(subject).toHaveText(opening);
  await expect(putBack).toHaveCount(0);

  // Leaving on purpose forgets it, and nothing typed means no question.
  await subject.fill("Never mind");
  await page.getByRole("link", { name: "← All campaigns" }).click();
  await leave.getByRole("button", { name: "Leave without saving" }).click();
  await expect(page).toHaveURL(/\/campaigns$/);
  // Back through the app, where the page was only hidden, and with a new load.
  await page.goBack();
  await expect(page).toHaveURL(/\/message$/);
  await expect(subject).toHaveText(opening);
  await page.reload();
  await expect(subject).toHaveText(opening);
  await page.getByRole("link", { name: "← All campaigns" }).click();
  await expect(page).toHaveURL(/\/campaigns$/);

  // Signing out asks as well, before the session ends.
  await page.goBack();
  await subject.fill("Not sent yet");
  await page.getByRole("button", { name: "Sign out" }).first().click();
  await leave.getByRole("button", { name: "Stay here" }).click();
  await expect(subject).toHaveText("Not sent yet");
  await page.getByRole("button", { name: "Sign out" }).first().click();
  await leave.getByRole("button", { name: "Leave without saving" }).click();
  await expect(page).toHaveURL(/\/sign-in/);
});

test("Back brings the typed message back", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const campaignId = await seedCampaign(workspaceId, [{ name: "Maya Stone" }]);
  const subject = page.getByRole("textbox", { name: "Subject" });

  await page.goto(`/campaigns/${campaignId}/recipients`);
  // Read-only until the page is ready; a press on a step before that can be lost.
  await expect(page.getByLabel("Search by name, email or number")).toBeEditable();
  await page
    .getByRole("navigation", { name: "Campaign steps" })
    .getByRole("link", { name: "Message" })
    .click();
  await subject.fill("Typed before going back");
  await page.goBack();
  await expect(page).toHaveURL(/\/recipients$/);
  await page.goto(`/campaigns/${campaignId}/message`);
  await expect(subject).toHaveText("Typed before going back");

  // Once saved it is the message, not something put back.
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Message saved." })).toBeVisible();
  await page.reload();
  await expect(subject).toHaveText("Typed before going back");
  await expect(page.getByText("This is the text you had not saved yet.")).toHaveCount(0);

  // Saved elsewhere since: what this tab saved before does not come back over it.
  await page.getByRole("link", { name: "← All campaigns" }).click();
  await query("update campaign set subject_template = 'From another tab' where id = $1", [
    campaignId,
  ]);
  await page.goto(`/campaigns/${campaignId}/message`);
  await expect(subject).toHaveText("From another tab");
});

test("put-back text saved with Next does not come back over a newer message", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const campaignId = await seedCampaign(workspaceId, [{ name: "Maya Stone" }]);
  const message = `/campaigns/${campaignId}/message`;
  const subject = page.getByRole("textbox", { name: "Subject" });
  const next = page.getByRole("button", { name: /^Next: review/ });
  const saved = page.getByRole("status").filter({ hasText: "Message saved." });
  const putBack = page.getByText("This is the text you had not saved yet.");
  const moved = page.getByText("The saved message changed since you typed this text.");
  const saveElsewhere = (text: string) =>
    query("update campaign set subject_template = $2 where id = $1", [campaignId, text]);

  await page.goto(message);
  await subject.fill("Typed before leaving");
  await page.goto(message);
  await expect(subject).toHaveText("Typed before leaving");
  await next.click();
  await expect(saved).toBeVisible();
  await saveElsewhere("From another tab");
  await page.goto(message);
  await expect(subject).toHaveText("From another tab");
  await expect(putBack).toHaveCount(0);
  await expect(moved).toHaveCount(0);

  // Text that was never saved is still there, but says that it is older.
  await subject.fill("Never saved");
  await saveElsewhere("Newer in another tab");
  await page.goto(message);
  await expect(subject).toHaveText("Never saved");
  await expect(moved).toBeVisible();
  // The step bar does not save it over the newer message by itself.
  await page
    .getByRole("navigation", { name: "Campaign steps" })
    .getByRole("link", { name: "Review" })
    .click();
  const leave = page.getByRole("alertdialog", { name: "Leave without saving?" });
  await leave.getByRole("button", { name: "Stay here" }).click();
  await page.getByRole("button", { name: "Use the saved message" }).click();
  await expect(subject).toHaveText("Newer in another tab");
  await expect(moved).toHaveCount(0);

  // The artist's own press does.
  await subject.fill("Mine after all");
  await saveElsewhere("Newer once more");
  await page.goto(message);
  await expect(moved).toBeVisible();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(saved).toBeVisible();
  await expect(moved).toHaveCount(0);
  await page.goto(message);
  await expect(subject).toHaveText("Mine after all");
  await expect(putBack).toHaveCount(0);
});

test("a save that fails keeps the typed message", async ({ page }) => {
  const { workspaceId, userId } = await signInAsNewMember(page, { ownWorkspace: true });
  const campaignId = await seedCampaign(workspaceId, [{ name: "Maya Stone" }]);
  const message = `/campaigns/${campaignId}/message`;
  const subject = page.getByRole("textbox", { name: "Subject" });
  const save = page.getByRole("button", { name: "Save", exact: true });
  const next = page.getByRole("button", { name: /^Next: review/ });
  const putBack = page.getByText("This is the text you had not saved yet.");

  // Offline: the request never reaches the server.
  await page.goto(message);
  await subject.fill("Typed while offline");
  await page.route("**/message", (route) =>
    route.request().method() === "POST" ? route.abort() : route.fallback(),
  );
  const failed = page.waitForEvent("requestfailed", (request) => request.method() === "POST");
  await save.click();
  await failed;
  await page.unroute("**/message");
  await page.goto(message);
  await expect(subject).toHaveText("Typed while offline");
  await expect(putBack).toBeVisible();

  // Signed out in the meantime: the save leads to the sign-in page.
  await subject.fill("Typed after the session ended");
  const cookies = await page.context().cookies();
  await query("update session set token = 'ended-' || token where user_id = $1", [userId]);
  await next.click();
  await expect(page).toHaveURL(/\/sign-in/);
  // Signed in again, in the same tab.
  await query("update session set token = substr(token, 7) where user_id = $1", [userId]);
  await page.context().addCookies(cookies);
  await page.goto(message);
  await expect(subject).toHaveText("Typed after the session ended");
  await expect(putBack).toBeVisible();

  // Saved at last: it is the message now, and nothing is put back.
  await next.click();
  await expect(page.getByRole("status").filter({ hasText: "Message saved." })).toBeVisible();
  await page.goto(message);
  await expect(subject).toHaveText("Typed after the session ended");
  await expect(putBack).toHaveCount(0);
});

test("signing out asks about a message left with Back", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const campaignId = await seedCampaign(workspaceId, [{ name: "Maya Stone" }]);
  const subject = page.getByRole("textbox", { name: "Subject" });
  const steps = page.getByRole("navigation", { name: "Campaign steps" });
  const leave = page.getByRole("alertdialog", { name: "Leave without saving?" });

  await page.goto(`/campaigns/${campaignId}/recipients`);
  await steps.getByRole("link", { name: "Message" }).click();
  await subject.fill("Typed before going back");
  await page.goBack();
  await expect(page).toHaveURL(/\/recipients$/);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(leave).toContainText("You typed a campaign message that is not saved yet.");
  await leave.getByRole("button", { name: "Stay here" }).click();
  await steps.getByRole("link", { name: "Message" }).click();
  await expect(subject).toHaveText("Typed before going back");

  await page.goBack();
  await page.getByRole("button", { name: "Sign out" }).click();
  await leave.getByRole("button", { name: "Leave without saving" }).click();
  await expect(page).toHaveURL(/\/sign-in/);
});

test("a step pressed during a slow save waits for it", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const campaignId = await seedCampaign(workspaceId, [{ name: "Maya Stone" }]);
  const subject = page.getByRole("textbox", { name: "Subject" });
  const steps = page.getByRole("navigation", { name: "Campaign steps" });
  const question = page.getByRole("alertdialog");
  let release = () => {};
  const slow = async () => {
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/message", async (route) => {
      if (route.request().method() === "POST") await held;
      await route.fallback();
    });
  };

  // Next, then a step: the save opens its own page, and nothing is asked.
  await page.goto(`/campaigns/${campaignId}/message`);
  await subject.fill("Saved with Next");
  await slow();
  await page.getByRole("button", { name: /^Next: review/ }).click();
  await steps.getByRole("link", { name: "People" }).click();
  await expect(question).toHaveCount(0);
  release();
  await expect(page).toHaveURL(/\/review/);
  await expect(question).toHaveCount(0);
  await page.unroute("**/message");

  // Save, then a step: it opens as soon as the message is saved.
  await page.goto(`/campaigns/${campaignId}/message`);
  await expect(subject).toHaveText("Saved with Next");
  await subject.fill("Saved with Save");
  await slow();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await steps.getByRole("link", { name: "People" }).click();
  await expect(question).toHaveCount(0);
  await expect(page).toHaveURL(/\/message$/);
  release();
  await expect(page).toHaveURL(/\/recipients/);
  await page.goto(`/campaigns/${campaignId}/message`);
  await expect(subject).toHaveText("Saved with Save");
  await page.unroute("**/message");

  // A step, then the menu and "Stay here": the last answer counts.
  await subject.fill("Saved and stayed");
  await slow();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await steps.getByRole("link", { name: "People" }).click();
  await page.getByRole("link", { name: "Contacts", exact: true }).first().click();
  await question.getByRole("button", { name: "Stay here" }).click();
  release();
  await expect(page.getByRole("status").filter({ hasText: "Message saved." })).toBeVisible();
  await expect(page).toHaveURL(/\/message$/);
  await expect(subject).toHaveText("Saved and stayed");
});

test("a message saved in another tab is not replaced without a word", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const campaignId = await seedCampaign(workspaceId, [{ name: "Maya Stone" }]);
  const message = `/campaigns/${campaignId}/message`;
  const refused = page.getByRole("alert").filter({ hasText: "changed somewhere else" });
  const nowSaved = page.getByText("This is the saved one.");
  const subject = page.getByRole("textbox", { name: "Subject" });
  const other = await page.context().newPage();

  await page.goto(message);
  await subject.fill("From the first tab");
  await other.goto(message);
  await other.getByRole("textbox", { name: "Subject" }).fill("From the second tab");
  await other.getByRole("button", { name: "Save", exact: true }).click();
  await expect(other.getByRole("status").filter({ hasText: "Message saved." })).toBeVisible();

  // The step bar saves first, and finds a message this tab never showed.
  await page
    .getByRole("navigation", { name: "Campaign steps" })
    .getByRole("link", { name: "Review" })
    .click();
  await expect(refused).toBeVisible();
  await expect(page).toHaveURL(/\/message$/);
  await expect(subject).toHaveText("From the first tab");
  await other.reload();
  await expect(other.getByRole("textbox", { name: "Subject" })).toHaveText("From the second tab");

  // Knowing that, the artist's own press replaces it.
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Message saved." })).toBeVisible();
  await expect(refused).toHaveCount(0);
  await other.reload();
  await expect(other.getByRole("textbox", { name: "Subject" })).toHaveText("From the first tab");

  // Or the artist takes the saved one.
  const saveElsewhere = async (text: string) => {
    await other.getByRole("textbox", { name: "Subject" }).fill(text);
    await other.getByRole("button", { name: "Save", exact: true }).click();
    await expect(other.getByRole("status").filter({ hasText: "Message saved." })).toBeVisible();
  };
  await saveElsewhere("Second again");
  await subject.fill("First again");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await refused.getByRole("button", { name: "Use the saved message" }).click();
  await expect(subject).toHaveText("Second again");
  await expect(refused).toHaveCount(0);
  await expect(nowSaved).toBeVisible();

  // Nothing typed here: the newer one is shown, and the page says so.
  await page.reload();
  await saveElsewhere("Second, once more");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(subject).toHaveText("Second, once more");
  await expect(nowSaved).toBeVisible();
});

async function seedHundred(workspaceId: string): Promise<string> {
  const campaignId = await seedCampaign(workspaceId, []);
  await query(
    `with people as (
       insert into contact (workspace_id, name, email, email_normalized, do_not_contact)
       select $1::uuid, 'Person ' || lpad(n::text, 3, '0'), 'p' || n || '@example.com',
         'p' || n || '@example.com', n = 2
       from generate_series(1, 100) n returning id, name, email
     ), places as (
       insert into campaign_recipient (workspace_id, campaign_id, contact_id, channel,
         display_name_snapshot)
       select $1::uuid, $2::uuid, id, 'email', name from people returning id, contact_id
     )
     insert into message (workspace_id, campaign_recipient_id, channel_account_id, to_address,
       subject, body)
     select $1::uuid, places.id, (select channel_account_id from campaign where id = $2::uuid),
       people.email,
       case when people.name = 'Person 003' then null else people.name || ', Night Drive' end,
       case when people.name = 'Person 003' then null
         else 'Hi ' || people.name || E',\\n\\nYou can listen here:\\n{{listen_link}}' end
     from places join people on people.id = places.contact_id`,
    [workspaceId, campaignId],
  );
  await query(
    `update campaign set subject_template = '{{first_name}}, Night Drive',
       body_template = E'Hi {{first_name}}, {{bpm}}:\\n{{listen_link}}' where id = $1`,
    [campaignId],
  );
  return campaignId;
}

test("a hundred messages stay readable, and a row opens the whole message", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const campaignId = await seedHundred(workspaceId);
  await page.goto(`/campaigns/${campaignId}/review`);
  await expect(page.getByRole("heading", { name: "100 messages" })).toBeVisible();

  // Closed rows hold no message text, and still say what is wrong.
  await expect(page.getByTestId("message-preview")).toHaveCount(0);
  const refused = page.getByRole("article", { name: "Person 002" });
  await expect(refused).toContainText("Marked do not contact: this message cannot be approved.");
  const unwritten = page.getByRole("article", { name: "Person 003" });
  await expect(unwritten).toContainText("No value for BPM.");
  await expect(unwritten.getByRole("heading").getByRole("button")).toHaveAccessibleDescription(
    "No value for BPM.",
  );
  await shot(page, "06-review-100");
  await page.setViewportSize(DESKTOP);
  await page.getByRole("button", { name: "2 need a look" }).click();
  await expect(page.getByRole("article")).toHaveCount(2);
  await page.getByRole("button", { name: "2 need a look" }).click();
  await expect(page.getByRole("article")).toHaveCount(100);

  // By keyboard: open, read, approve; the focus stays on this person.
  const first = page.getByRole("article", { name: "Person 001" });
  const row = first.getByRole("heading").getByRole("button");
  await row.focus();
  await page.keyboard.press("Enter");
  await expect(row).toHaveAttribute("aria-expanded", "true");
  await expect(first.getByTestId("message-preview")).toContainText("Hi Person 001,");
  await expect(first.getByTestId("message-preview")).toContainText("/l/••••••••/opt-out");
  if (process.env.E2E_SHOTS) await row.evaluate((element) => element.scrollIntoView());
  await shot(page, "07-review-open");
  await page.setViewportSize(DESKTOP);
  await page.keyboard.press("Tab");
  await expect(first.getByRole("button", { name: /^Approve and send/ })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(first.getByText("Waiting to send", { exact: true })).toBeVisible();
  await expect(row).toBeFocused();

  // A change that cannot be saved stops the main button, and says so.
  const fourth = await openMessage(page, "Person 004");
  await fourth.getByText("Edit this message").click();
  const fourthText = fourth.getByRole("textbox", { name: "Message" });
  await fourthText.fill("Only for you: {{nope}}\n{{listen_link}}");
  await page.getByRole("button", { name: "Approve and send 97 messages" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "could not be saved" })).toBeVisible();
  const question = page.getByRole("alertdialog", { name: "Approve and send 97 messages?" });
  await expect(question).toBeHidden();
  // Closing the row keeps the text.
  const fourthRow = fourth.getByRole("heading").getByRole("button");
  await fourthRow.click();
  await fourthRow.click();
  await expect(fourthText).toContainText("Only for you: {{nope}}");
  // A change that can be saved is saved by the main button, then it asks.
  await fourthText.fill("Only for you:\n{{listen_link}}");
  await page.getByRole("button", { name: "Approve and send 97 messages" }).click();
  await expect(question).toContainText("97 emails go out from nova@example.com, one at a time");
  await expect(question).toContainText("2 drafts are not included");
  await expect(question.getByRole("button", { name: "Hold to send 97 messages" })).toBeEnabled();
  await question.getByRole("button", { name: "Go back" }).click();
  await expect(fourth.getByTestId("message-preview")).toContainText("Only for you:");

  await page.getByRole("button", { name: "Approve and send 97 messages" }).click();
  await shot(page, "08-approve-all");
  await page.setViewportSize(DESKTOP);
  // A quick press, or letting go too soon, sends nothing and says to keep holding.
  const send = question.getByRole("button", { name: "Hold to send 97 messages" });
  await send.click();
  await expect(question.getByRole("status")).toHaveText(/Keep holding to send/);
  await send.click({ delay: 1000 });
  await expect(question).toBeVisible();
  // Held on an iPhone-sized screen: the bar fills, then a burst, then the result.
  await page.setViewportSize({ width: 390, height: 844 });
  const folder = process.env.E2E_SHOTS;
  await send.hover();
  const before = await send.boundingBox();
  await page.mouse.down();
  await page.waitForTimeout(1000);
  // The line about letting go keeps its place, so the button stays under the
  // mouse; a pressed button goes down by one pixel.
  expect((await send.boundingBox())?.y).toBe((before?.y ?? 0) + 1);
  if (folder) await page.screenshot({ path: `${folder}/08b-holding-phone.png` });
  await page.waitForTimeout(1200);
  await page.mouse.up();
  await expect(question.getByRole("button", { name: "Approving…" })).toBeVisible();
  if (folder) await page.screenshot({ path: `${folder}/08c-held-phone.png` });
  const result = page.getByRole("status").filter({ hasText: "97 messages approved." });
  await expect(result).toBeFocused();
  await shot(page, "09-approved");
  await page.setViewportSize(DESKTOP);

  await page.getByRole("button", { name: "Open all" }).click();
  await expect(page.getByTestId("message-preview")).toHaveCount(99);
  await page.getByRole("button", { name: "Close all" }).click();
  await expect(page.getByTestId("message-preview").first()).toBeHidden();
});

test("showing only what needs a look keeps a message with unsaved edits", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const campaignId = await seedHundred(workspaceId);
  await page.goto(`/campaigns/${campaignId}/review`);
  const fifth = await openMessage(page, "Person 005");
  await fifth.getByText("Edit this message").click();
  const text = fifth.getByRole("textbox", { name: "Message" });
  await text.fill("Only for you:\n{{listen_link}}");
  const filter = page.getByRole("button", { name: "2 need a look" });
  await filter.click();
  await expect(page.getByRole("article")).toHaveCount(3);
  await expect(text).toContainText("Only for you:");
  await filter.click();
  await expect(page.getByRole("article")).toHaveCount(100);
  await expect(text).toContainText("Only for you:");
});

test("a link to one message opens its row", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const campaignId = await seedHundred(workspaceId);
  const [message] = await query<{ id: string }>(
    `select m.id from message m where m.workspace_id = $1 and m.subject = 'Person 050, Night Drive'`,
    [workspaceId],
  );
  await page.goto(`/campaigns/${campaignId}/review#${message?.id}`);
  const person = page.getByRole("article", { name: "Person 050" });
  await expect(person.getByTestId("message-preview")).toContainText("Hi Person 050,");
  await expect(person).toBeInViewport();
  await expect(page.getByTestId("message-preview")).toHaveCount(1);
});

test("with email buttons on, the review shows an email's links as buttons", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const campaignId = await seedCampaign(workspaceId, [
    { name: "Maya Example" },
    { name: "Sam Example", channel: "soundcloud" },
  ]);
  await query(
    `update message set subject = 'Night Drive', body = E'Hi there,\\n{{listen_link}}'
     where workspace_id = $1`,
    [workspaceId],
  );
  await query(
    `update campaign set subject_template = 'Night Drive',
       body_template = E'Hi there,\\n{{listen_link}}' where id = $1`,
    [campaignId],
  );
  await query(`update workspace set email_buttons = true where id = $1`, [workspaceId]);
  await page.goto(`/campaigns/${campaignId}/review`);
  const email = (await openMessage(page, "Maya Example")).getByTestId("message-preview");
  await expect(email.getByText("Listen", { exact: true })).toBeVisible();
  // The listening link is the button; only the opt-out link is still an address.
  await expect(email).not.toContainText(/\/l\/•{8}(?!\/opt-out)/);
  await expect(email).toContainText("/l/••••••••/opt-out");
  // Direct messages are plain text: the link stays as it is.
  const direct = (await openMessage(page, "Sam Example")).getByTestId("message-preview");
  await expect(direct).toContainText("/l/••••••••");
  await expect(direct.getByText("Listen", { exact: true })).toHaveCount(0);

  await query(`update workspace set email_buttons = false where id = $1`, [workspaceId]);
  await page.reload();
  const plain = (await openMessage(page, "Maya Example")).getByTestId("message-preview");
  await expect(plain).toContainText("Hi there,");
  await expect(plain.getByText("Listen", { exact: true })).toHaveCount(0);
});

test("only someone who cannot have the message yet can be removed", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const campaignId = await seedCampaign(workspaceId, [
    { name: "Mara Example" },
    { name: "Ines Example" },
  ]);
  // Both drafts carry the address of someone who must not be contacted.
  await query(
    `insert into contact (workspace_id, name, email, email_normalized, do_not_contact)
     values ($1, 'Theo Example', 'theo@example.com', 'theo@example.com', true)`,
    [workspaceId],
  );
  await query(
    `update message set to_address = 'theo@example.com', subject = 'Night Drive',
       body = E'Listen here:\n{{listen_link}}' where workspace_id = $1`,
    [workspaceId],
  );
  await query(
    `update campaign set subject_template = 'Night Drive',
       body_template = E'Listen here:\n{{listen_link}}' where id = $1`,
    [campaignId],
  );
  // The email to Ines may have arrived before it went back to draft.
  await query(
    `insert into message_transition (workspace_id, message_id, from_state, to_state, actor_kind,
       reason)
     select m.workspace_id, m.id, 'sending', 'failed', 'worker', 'delivery_unknown'
     from message m join campaign_recipient r on r.id = m.campaign_recipient_id
     where m.workspace_id = $1 and r.display_name_snapshot = 'Ines Example'`,
    [workspaceId],
  );

  await page.goto(`/campaigns/${campaignId}/review`);
  const blocked = "The address on this message belongs to a contact marked do not contact";
  const help = "remove them from this campaign and add them again";
  const mara = page.getByRole("article", { name: "Mara Example" });
  await expect(mara).toContainText(blocked);
  await expect(mara).toContainText(help);
  const ines = page.getByRole("article", { name: "Ines Example" });
  await expect(ines).toContainText(blocked);
  await expect(ines).not.toContainText(help);

  await page.goto(`/campaigns/${campaignId}/recipients`);
  await expect(page.getByRole("heading", { name: "In this campaign (2)" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Remove Ines Example (Email)" })).toHaveCount(0);
  await shot(page, "08-remove");
  await page.getByRole("button", { name: "Remove Mara Example (Email)" }).click();
  await expect(page.getByRole("heading", { name: "In this campaign (1)" })).toBeVisible();
});
