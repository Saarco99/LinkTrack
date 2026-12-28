import { expect, test, type Page, type Route } from "@playwright/test";
import { giveTracksAudio, query } from "./support/campaign-message";
import { approveAll, openMessage } from "./support/campaign-review";
import { closeSettings, openSettings, settingsLine } from "./support/campaign-settings";
import { canReachDatabase, signInAsNewMember } from "./support/member";

test.skip(
  !canReachDatabase,
  "set E2E_DATABASE_URL and E2E_AUTH_SECRET to the external instance's database and secret",
);

// Fictional people and example.com addresses only (CLAUDE.md §9). The worker
// that sends email does not run in this suite.

const NARROW = { width: 320, height: 640 };
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 900 };

/** Set E2E_SHOTS to a folder to keep a picture of each screen at both sizes. */
async function shot(page: Page, name: string): Promise<void> {
  const folder = process.env.E2E_SHOTS;
  if (!folder) return;
  const before = page.viewportSize();
  for (const viewport of [PHONE, DESKTOP]) {
    await page.setViewportSize(viewport);
    // Buttons ease into their new width.
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${folder}/${name}-${viewport.width}.png` });
  }
  if (before) await page.setViewportSize(before);
}

const fits = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

interface SeedOptions {
  accounts?: readonly string[];
}

/** Two tracks that play, two people on a list, and the email accounts. */
async function seed(workspaceId: string, { accounts = ["nova@example.com"] }: SeedOptions = {}) {
  await query(
    `insert into artist_profile (workspace_id, display_name) values ($1, 'Nova Lights')`,
    [workspaceId],
  );
  await query(
    `insert into track (workspace_id, title, version)
     values ($1, 'Harbour Lights', 'Extended Mix'), ($1, 'Night Drive', null)`,
    [workspaceId],
  );
  await giveTracksAudio(workspaceId);
  for (const name of ["Mara", "Ines"]) {
    await query(
      `insert into contact (workspace_id, name, email, email_normalized, tags)
       values ($1, $2, $3, $3, '{techno djs}')`,
      [workspaceId, `${name} Example`, `${name.toLowerCase()}@example.com`],
    );
  }
  for (const email of accounts) {
    await query(
      `insert into channel_account (workspace_id, label, from_name, from_email, smtp_host,
         smtp_port, smtp_security, smtp_username, credentials_encrypted)
       values ($1, $2, 'Nova Lights', $2, 'smtp.example.com', 587, 'starttls', $2,
         'not-used-by-this-spec')`,
      [workspaceId, email],
    );
  }
}

async function seedPreset(workspaceId: string, values: { name: string; download?: boolean }) {
  await query(
    `insert into campaign_preset (workspace_id, name, list_name, subject_template, body_template,
       link_expiry_days, allow_download)
     values ($1, $2, 'techno djs', '{{track}} for {{first_name}}',
       E'Hi {{first_name}},\\n{{listen_link}}', 7, $3)`,
    [workspaceId, values.name, values.download ?? false],
  );
}

const campaigns = (workspaceId: string) =>
  query<{
    name: string;
    title: string;
    link_expiry_days: number;
    allow_download: boolean;
    feedback_before_download: boolean;
    play_limit: number | null;
    from_email: string | null;
  }>(
    `select c.name, t.title, c.link_expiry_days, c.allow_download, c.feedback_before_download,
       c.play_limit, a.from_email
     from campaign c join track t on t.id = c.track_id
     left join channel_account a on a.id = c.channel_account_id
     where c.workspace_id = $1 order by c.created_at`,
    [workspaceId],
  );

const next = (page: Page) => page.getByRole("button", { name: "Next: pick people" });
const track = (page: Page) => page.getByLabel("Track", { exact: true });
const name = (page: Page) => page.getByLabel("Campaign name");

test("a second campaign needs only a track, and downloads wait for the artist", async ({
  page,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await seed(workspaceId, { accounts: ["label@example.com", "nova@example.com"] });
  await page.setViewportSize(NARROW);

  // The first campaign: nobody chose anything yet.
  await page.goto("/campaigns");
  await page.getByRole("link", { name: "New campaign" }).click();
  await expect(settingsLine(page)).toHaveText(
    "Link works for 30 days · Downloads off · From label@example.com",
  );
  await expect(page.getByText("Same as your last campaign.")).toHaveCount(0);
  await expect(page.getByText("Start from a preset?")).toHaveCount(0);
  await expect(page.getByLabel("Allow downloads")).toBeHidden();
  expect(await fits(page)).toBe(true);
  await shot(page, "01-first-campaign");

  // Nothing is picked for the artist, so no track goes out by mistake.
  await next(page).click();
  await expect(track(page)).toBeFocused();
  await expect(page.getByText("Choose one of the options.")).toBeVisible();
  await expect(page.getByText("This field is required.")).toHaveCount(0);

  // The name follows the track until the artist types one.
  await track(page).selectOption({ label: "Night Drive" });
  await expect(name(page)).toHaveValue("Night Drive");
  await track(page).selectOption({ label: "Harbour Lights (Extended Mix)" });
  await expect(name(page)).toHaveValue("Harbour Lights (Extended Mix)");
  await name(page).fill("Summer promo");
  await track(page).selectOption({ label: "Night Drive" });
  await expect(name(page)).toHaveValue("Summer promo");
  await name(page).fill("");
  await name(page).blur();
  await expect(name(page)).toHaveValue("Night Drive");

  await openSettings(page);
  await page.getByLabel("Send from").selectOption({ label: "nova@example.com <nova@example.com>" });
  await page.getByLabel("Link works for (days)").fill("14");
  await page.getByLabel("Allow downloads").check();
  await page.getByLabel("Ask for feedback before a download").check();
  await page.getByLabel("Plays per person").selectOption({ label: "3 plays" });
  const chosen =
    "Link works for 14 days · Downloads after feedback · 3 plays per person · From nova@example.com";
  await expect(settingsLine(page)).toHaveText(chosen);
  expect(await fits(page)).toBe(true);
  await shot(page, "02-settings-open");
  await next(page).click();
  await expect(page).toHaveURL(/\/recipients/);

  // The second one, in the same tab: Next.js kept the page, the form is fresh.
  await page.getByRole("link", { name: "← All campaigns" }).click();
  await page.getByRole("link", { name: "New campaign" }).click();
  await expect(settingsLine(page)).toHaveText(chosen);
  await expect(page.getByText("Same as your last campaign.")).toBeVisible();
  await expect(name(page)).toHaveValue("");
  await expect(track(page)).toHaveValue("");
  await track(page).selectOption({ label: "Harbour Lights (Extended Mix)" });
  await shot(page, "03-second-campaign");
  await next(page).click();
  await expect(page).toHaveURL(/\/recipients/);
  const same = {
    link_expiry_days: 14,
    allow_download: true,
    feedback_before_download: true,
    play_limit: 3,
    from_email: "nova@example.com",
  };
  expect(await campaigns(workspaceId)).toEqual([
    { name: "Night Drive", title: "Night Drive", ...same },
    { name: "Harbour Lights (Extended Mix)", title: "Harbour Lights", ...same },
  ]);

  // Another artist's workspace starts from the beginning.
  const other = await signInAsNewMember(page, { ownWorkspace: true });
  await seed(other.workspaceId);
  await page.goto("/campaigns/new");
  await expect(settingsLine(page)).toHaveText("Link works for 30 days · Downloads off");
});

test("a preset fills in the form with one press and writes the messages", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await seed(workspaceId);
  await seedPreset(workspaceId, { name: "Techno DJs", download: true });
  await page.setViewportSize(NARROW);

  await page.goto("/campaigns/new");
  const question = page.getByRole("group", { name: "Start from a preset?" });
  await expect(question.getByRole("link", { name: "No preset" })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await track(page).selectOption({ label: "Night Drive" });
  await question.getByRole("link", { name: "Techno DJs" }).click();
  await expect(question.getByRole("status")).toContainText("adds the people on your list");
  await expect(settingsLine(page)).toHaveText("Link works for 7 days · Downloads on");
  await expect(page.getByText("From your preset “Techno DJs”.")).toBeVisible();
  await expect(track(page)).toHaveValue(/.+/);
  await expect(name(page)).toHaveValue("Night Drive: Techno DJs");
  expect(await fits(page)).toBe(true);
  await shot(page, "04-preset-picked");

  // Changed their mind, twice: the settings go along each time.
  await question.getByRole("link", { name: "No preset" }).click();
  await expect(settingsLine(page)).toHaveText("Link works for 30 days · Downloads off");
  await expect(name(page)).toHaveValue("Night Drive");
  await expect(next(page)).toBeVisible();
  await question.getByRole("link", { name: "Techno DJs" }).click();

  // What is shown is what counts, also when it differs from the preset.
  await openSettings(page);
  await page.getByLabel("Allow downloads").uncheck();
  await expect(settingsLine(page)).toHaveText("Link works for 7 days · Downloads off");
  await page.getByRole("button", { name: "Next: review" }).click();
  await expect(page).toHaveURL(/\/review$/);
  await expect(page.getByRole("status").filter({ hasText: "2 messages added." })).toBeVisible();
  await expect(page.getByRole("article", { name: "Mara Example" })).toContainText(
    "Night Drive for Mara",
  );
  expect(await campaigns(workspaceId)).toMatchObject([
    { name: "Night Drive: Techno DJs", link_expiry_days: 7, allow_download: false },
  ]);
  const states = await query<{ state: string }>(
    "select state from message where workspace_id = $1",
    [workspaceId],
  );
  expect(states.map(({ state }) => state)).toEqual(["draft", "draft"]);

  // Deleted in another tab: the page says so and keeps the rest.
  await page.goto("/campaigns/new");
  await track(page).selectOption({ label: "Night Drive" });
  await question.getByRole("link", { name: "Techno DJs" }).click();
  await query("delete from campaign_preset where workspace_id = $1", [workspaceId]);
  await page.getByRole("button", { name: "Next: review" }).click();
  await expect(page.getByText("This preset no longer exists.")).toBeVisible();
  await expect(question).toHaveCount(0);
  await expect(name(page)).toHaveValue("Night Drive");
  await track(page).selectOption({ label: "Harbour Lights (Extended Mix)" });
  await expect(name(page)).toHaveValue("Harbour Lights (Extended Mix)");
  await expect(settingsLine(page)).toHaveText("Link works for 7 days · Downloads on");
  await next(page).click();
  await expect(page).toHaveURL(/\/recipients/);
});

test("the form sends what is shown before the page's scripts are there", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await seed(workspaceId);
  await seedPreset(workspaceId, { name: "Techno DJs" });
  const held: Route[] = [];
  let holding = true;
  await page.route("**/_next/static/**/*.js", (route) =>
    holding ? void held.push(route) : route.continue(),
  );

  // A preset is a link, so the server fills in the form.
  await page.goto("/campaigns/new", { waitUntil: "commit" });
  await page.getByRole("link", { name: "Techno DJs" }).click();
  await expect(page).toHaveURL(/\/campaigns\/new\?preset=/);
  await expect(settingsLine(page)).toHaveText("Link works for 7 days · Downloads off");
  await track(page).selectOption({ label: "Night Drive" });
  await openSettings(page);
  await page.getByLabel("Link works for (days)").fill("5");
  await page.getByRole("button", { name: "Next: review" }).click();
  expect(held.length).toBeGreaterThan(0);

  holding = false;
  await Promise.all(held.map((route) => route.continue().catch(() => undefined)));
  await expect(page).toHaveURL(/\/review$/);
  expect(await campaigns(workspaceId)).toMatchObject([
    { name: "Night Drive: Techno DJs", title: "Night Drive", link_expiry_days: 5 },
  ]);
});

test("the form starts afresh when another track is sent", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await seed(workspaceId);

  // One tab and only links, because Next.js then keeps the pages it leaves.
  const sendFrom = async (title: string) => {
    await page.getByRole("link", { name: "Tracks", exact: true }).click();
    await page.getByRole("link", { name: title }).first().click();
    await page.getByRole("link", { name: "Send this track" }).click();
  };
  await sendFrom("Harbour Lights");
  await expect(name(page)).toHaveValue("Harbour Lights (Extended Mix)");
  await sendFrom("Night Drive");
  await expect(name(page)).toHaveValue("Night Drive");
  await expect(track(page).locator("option:checked")).toHaveText("Night Drive");
});

test("the form follows a preset that was edited in between", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await seed(workspaceId);
  await seedPreset(workspaceId, { name: "Techno DJs", download: true });
  const campaignList = () => page.getByRole("link", { name: "← All campaigns" }).click();

  await page.goto("/campaigns/new");
  await track(page).selectOption({ label: "Night Drive" });
  await page.getByRole("link", { name: "Techno DJs" }).click();
  await expect(settingsLine(page)).toHaveText("Link works for 7 days · Downloads on");
  await campaignList();
  await page.getByRole("link", { name: "Presets" }).click();
  await page.getByRole("link", { name: "Techno DJs" }).click();
  await openSettings(page);
  await page.getByLabel("Allow downloads").filter({ visible: true }).uncheck();
  await page.getByLabel("Preset name").fill("House DJs");
  await page.getByRole("button", { name: "Save preset" }).click();
  await expect(page.getByText("Preset saved.")).toBeVisible();
  await campaignList();
  await page.getByRole("link", { name: "New campaign" }).click();
  await expect(page.getByRole("link", { name: "House DJs" })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(settingsLine(page)).toHaveText("Link works for 7 days · Downloads off");
  await expect(name(page)).toHaveValue("Night Drive: House DJs");
});

test("settings changed before the scripts are there show in the line", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await seed(workspaceId);
  const held: Route[] = [];
  let holding = true;
  await page.route("**/_next/static/**/*.js", (route) =>
    holding ? void held.push(route) : route.continue(),
  );
  await page.goto("/campaigns/new", { waitUntil: "commit" });
  await openSettings(page);
  await page.getByLabel("Allow downloads").check();
  await closeSettings(page);
  await expect(page.getByLabel("Allow downloads")).toBeHidden();
  await expect(settingsLine(page)).toHaveText("Link works for 30 days · Downloads off");
  expect(held.length).toBeGreaterThan(0);
  holding = false;
  await Promise.all(held.map((route) => route.continue()));
  await expect(settingsLine(page)).toHaveText("Link works for 30 days · Downloads on");
});

test("a track picked before the scripts are there names the campaign", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await seed(workspaceId);
  const held: Route[] = [];
  let holding = true;
  await page.route("**/_next/static/**/*.js", (route) =>
    holding ? void held.push(route) : route.continue(),
  );
  await page.goto("/campaigns/new", { waitUntil: "commit" });
  await track(page).selectOption({ label: "Night Drive" });
  await expect(name(page)).toHaveValue("");
  holding = false;
  await Promise.all(held.map((route) => route.continue()));
  await expect(name(page)).toHaveValue("Night Drive");
  await expect(track(page)).toHaveValue(/.+/);
});

test("an approved campaign is offered as a preset once", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await seed(workspaceId);
  await page.setViewportSize(NARROW);

  await page.goto("/campaigns/new");
  await track(page).selectOption({ label: "Night Drive" });
  await openSettings(page);
  await page.getByLabel("Allow downloads").check();
  await next(page).click();
  await page.getByLabel("Mara Example", { exact: true }).check();
  await page.getByLabel("Ines Example", { exact: true }).check();
  await page.getByRole("button", { name: "Next: write the message" }).click();
  await page.getByRole("textbox", { name: "Subject" }).fill("{{track}} for you");
  await page.getByRole("button", { name: "Next: review 2 messages" }).click();
  const save = page.getByRole("link", { name: "Save as preset" });
  await expect(page.getByRole("heading", { name: "2 messages" })).toBeVisible();
  await expect(save).toHaveCount(0);
  await approveAll(page, 2);
  await expect(save).toBeVisible();
  await expect.soft(page.getByText("your list “techno djs” and the link settings")).toBeVisible();
  expect(await fits(page)).toBe(true);
  await shot(page, "05-offer");

  // The offer opens the preset form with everything this campaign had.
  await save.click();
  await expect(page).toHaveURL(/\/campaigns\/presets\/new\?from=/);
  await expect(page.getByLabel("Preset name")).toHaveValue("techno djs");
  await expect(page.getByLabel("Send to")).toHaveValue("techno djs");
  await expect(page.getByRole("textbox", { name: "Subject" })).toHaveText("Track for you");
  await expect(settingsLine(page)).toHaveText("Link works for 30 days · Downloads on");
  expect(await fits(page)).toBe(true);
  await shot(page, "06-preset-from-campaign");

  // A problem in the folded settings opens them.
  await openSettings(page);
  const days = page.getByLabel("Link works for (days)").filter({ visible: true });
  await days.fill("900");
  await closeSettings(page);
  await expect(days).toBeHidden();
  await page.getByRole("button", { name: "Save preset" }).click();
  await expect(days).toBeFocused();
  await expect(page.getByLabel("Allow downloads").filter({ visible: true })).toBeChecked();
  await days.fill("30");
  await page.getByRole("button", { name: "Save preset" }).click();
  await expect(page.getByText("Preset saved.")).toBeVisible();
  await expect(
    page.getByText("Sends to “techno djs” · Link works for 30 days · Downloads on"),
  ).toBeVisible();
  await shot(page, "07-presets");

  // Not offered on a later visit to the campaign.
  await page.getByRole("link", { name: "← All campaigns" }).click();
  await page.getByRole("link", { name: "Night Drive" }).first().click();
  await expect(page.getByRole("heading", { name: "2 messages" })).toBeVisible();
  await expect(save).toHaveCount(0);

  // The next campaign starts from the preset in one press.
  await page.goto("/campaigns/new");
  await page.getByRole("link", { name: "techno djs" }).click();
  await track(page).selectOption({ label: "Harbour Lights (Extended Mix)" });
  await page.getByRole("button", { name: "Next: review" }).click();
  await expect(page.getByRole("heading", { name: "2 messages" })).toBeVisible();
  await approveAll(page, 2);
  // It came from a preset, so there is nothing to save.
  await expect(save).toHaveCount(0);
});

/** Drafts for one person each, so nobody's list fits; opened again from the campaign list. */
async function draft(page: Page, campaign: string, subject: string) {
  await page.goto("/campaigns/new");
  await track(page).selectOption({ label: "Night Drive" });
  await name(page).fill(campaign);
  await next(page).click();
  await page.getByLabel("Mara Example", { exact: true }).check();
  await page.getByRole("button", { name: "Next: write the message" }).click();
  await page.getByRole("textbox", { name: "Subject" }).fill(subject);
  await page.getByRole("button", { name: "Next: review the message" }).click();
  await expect(page.getByRole("heading", { name: "1 message" })).toBeVisible();
}

async function openCampaign(page: Page, campaign: string) {
  await page.getByRole("link", { name: "← All campaigns" }).click();
  await page.getByRole("link", { name: campaign }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: campaign })).toBeVisible();
  await expect(page.getByRole("heading", { name: "1 message" })).toBeVisible();
}

test("the offer comes once, and stays away for an artist who does not want it", async ({
  page,
}) => {
  test.slow();
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await seed(workspaceId);
  await draft(page, "First push", "One for you");
  await draft(page, "Second push", "Two for you");
  const save = page.getByRole("link", { name: "Save as preset" });
  const never = page.getByRole("button", { name: "Don’t ask again" });

  // One tab and only links from here, because Next.js keeps the pages it leaves.
  await openCampaign(page, "First push");
  await approveAll(page, 1);
  await expect(save).toBeVisible();
  // The campaign went to one of two people on the list, so no list is promised.
  await expect
    .soft(page.getByText("A preset keeps the message and the link settings."))
    .toBeVisible();
  await openCampaign(page, "Second push");
  await openCampaign(page, "First push");
  await expect(save).toHaveCount(0);

  await openCampaign(page, "Second push");
  await approveAll(page, 1);
  await never.click();
  await expect(never).toHaveCount(0);
  await expect(
    page.getByRole("status").filter({ hasText: "won’t offer this again" }),
  ).toBeFocused();
  await openCampaign(page, "First push");
  await expect(save).toHaveCount(0);
});

test("no empty bar stays behind for an artist who wants no offers", async ({ page }) => {
  test.slow();
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await seed(workspaceId);
  await draft(page, "First push", "One for you");
  await approveAll(page, 1);
  await page.getByRole("button", { name: "Don’t ask again" }).click();

  // Approved from its own row, so there is no result to tell in the bar either.
  await draft(page, "Second push", "Two for you");
  await openMessage(page, "Mara Example");
  await page.getByRole("button", { name: "Approve and send the message to Mara Example" }).click();
  await expect(page.getByText("0 sent, 1 waiting to send.")).toBeVisible();
  await expect(page.locator("[data-step-bar]:visible")).toHaveCount(0);
});

test("Save as preset opens with this campaign, whatever the form had before", async ({ page }) => {
  test.slow();
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await seed(workspaceId);
  await draft(page, "First push", "One for you");
  await draft(page, "Second push", "Two for you");
  const subject = page.getByRole("textbox", { name: "Subject" });
  const save = page.getByRole("link", { name: "Save as preset" });

  // New preset, left without saving, in the same tab.
  await page.getByRole("link", { name: "← All campaigns" }).click();
  await page.getByRole("link", { name: "Presets" }).click();
  await page.getByRole("link", { name: "New preset" }).click();
  await expect(page.getByLabel("Send to")).toHaveValue("techno djs");
  await page.getByRole("link", { name: "← All presets" }).click();

  for (const [campaign, text] of [
    ["First push", "One for you"],
    ["Second push", "Two for you"],
  ] as const) {
    await openCampaign(page, campaign);
    await approveAll(page, 1);
    await save.click();
    await expect(page).toHaveURL(/\/campaigns\/presets\/new\?from=/);
    await expect(subject).toHaveText(text);
    // Nobody is added in silence: the form says that no list fits.
    await expect(page.getByLabel("Send to")).toHaveValue("");
    await expect(page.getByText("are not exactly one of your lists")).toBeVisible();
    await shot(page, "08-no-list");
    await page.getByRole("link", { name: "← All presets" }).click();
  }
});
