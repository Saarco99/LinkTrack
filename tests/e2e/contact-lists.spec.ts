import { expect, test, type Page } from "@playwright/test";
import { query } from "./support/campaign-message";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { seedSender, seedTracks } from "./support/releases";

test.skip(
  !canReachDatabase,
  "set E2E_DATABASE_URL and E2E_AUTH_SECRET to the external instance's database and secret",
);

// Fictional people and example.com addresses only (CLAUDE.md §9).

async function seedContacts(workspaceId: string, names: string[], tags: string[] = []) {
  const ids: string[] = [];
  for (const name of names) {
    const email = `${name.split(" ")[0]?.toLowerCase()}@example.com`;
    const [row] = await query<{ id: string }>(
      `insert into contact (workspace_id, name, email, email_normalized, tags)
       values ($1, $2, $3, $3, $4) returning id`,
      [workspaceId, name, email, tags],
    );
    if (!row) throw new Error("insert returned no row");
    ids.push(row.id);
  }
  return ids;
}

/** Saves a picture of the page when asked to: set SHOTS_DIR to a folder outside the repo. */
async function shot(page: Page, name: string, fullPage = true) {
  const folder = process.env.SHOTS_DIR;
  if (folder) await page.screenshot({ path: `${folder}/${name}.png`, fullPage });
}

test("an artist puts people on a list from the contacts screen and looks after it", async ({
  page,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await seedContacts(workspaceId, ["Mara Example", "Ines Example", "Theo Example"]);

  await page.goto("/contacts");
  await page.getByRole("checkbox", { name: "Select Mara Example" }).check();
  await page.getByRole("checkbox", { name: "Select Ines Example" }).check();
  await expect(page.getByText("2 people selected")).toBeVisible();
  await page.getByLabel("Add to list").selectOption({ label: "New list…" });

  // Error state: a new list needs a name, and the ticks stay.
  await page.getByRole("button", { name: "Add to list" }).click();
  await expect(page.getByText("Give the list a name.")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Select Mara Example" })).toBeChecked();
  await shot(page, "contacts-pick");

  await page.getByLabel("New list name").fill("Techno DJs");
  await page.getByRole("button", { name: "Add to list" }).click();
  await expect(page.getByText("Added 2 people to “techno djs”.")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Select Mara Example" })).not.toBeChecked();
  await page.getByRole("link", { name: "Open the list" }).click();

  await expect(page.getByRole("heading", { name: "techno djs" })).toBeVisible();
  await expect(page.getByText("2 people", { exact: true })).toBeVisible();
  await expect(page.getByText("Not in a campaign yet")).toBeVisible();
  const people = page.getByRole("list", { name: "People on this list" });
  await expect(people.getByRole("listitem")).toHaveCount(2);

  await page.getByLabel("Search this list").fill("ines");
  await page.getByRole("button", { name: "Show", exact: true }).click();
  await expect(people.getByRole("listitem")).toHaveCount(1);
  await page.getByRole("checkbox", { name: "Select Ines Example" }).check();
  await page.getByRole("button", { name: "Remove selected from list" }).click();
  await expect(page.getByText("1 person", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: "Add people", exact: true }).click();
  await page.getByRole("group", { name: "Add people" }).getByLabel("Theo Example").check();
  await page.getByRole("button", { name: "Add selected to list" }).click();
  await expect(page.getByText("2 people", { exact: true })).toBeVisible();

  await page.getByLabel("Name", { exact: true }).fill("Warm-up DJs");
  await page.getByRole("button", { name: "Rename" }).click();
  await expect(page.getByRole("heading", { name: "warm-up djs" })).toBeVisible();

  await page.getByRole("button", { name: "Delete list" }).click();
  await expect(page.getByText("The 2 people on it stay in your contacts.")).toBeVisible();
  await shot(page, "list-delete-confirm");
  await page.getByRole("button", { name: "Keep the list" }).click();
  await expect(page.getByRole("button", { name: "Delete list" })).toBeFocused();
  await page.getByRole("button", { name: "Delete list" }).click();
  await page.getByRole("button", { name: "Yes, delete the list" }).click();
  await expect(page.getByText("List deleted.", { exact: false })).toBeVisible();

  await page.goto("/contacts");
  await expect(page.getByRole("link", { name: "Theo Example" }).first()).toBeAttached();
});

test("a list shows everyone on it in pages", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const names = Array.from(
    { length: 55 },
    (_, index) => `Dj${String(index + 1).padStart(2, "0")} Example`,
  );
  await seedContacts(workspaceId, names, ["openers"]);

  await page.goto("/contacts/lists");
  await expect(page.getByRole("listitem").filter({ hasText: "openers" })).toContainText(
    "55 people",
  );
  await page.getByRole("link", { name: "openers" }).click();
  const people = page.getByRole("list", { name: "People on this list" });
  const pages = page.getByRole("navigation", { name: "Pages" });
  await expect(people.getByRole("listitem")).toHaveCount(50);
  await expect(pages).toContainText("1–50 of 55");
  await pages.getByRole("link", { name: "Next" }).click();
  await expect(people.getByRole("listitem")).toHaveCount(5);
  await expect(page.getByRole("link", { name: "Dj55 Example" })).toBeVisible();
  await expect(pages).toContainText("51–55 of 55");
});

test("the new-list picker keeps choices across its pages", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const names = Array.from(
    { length: 25 },
    (_, index) => `Dj${String(index + 1).padStart(2, "0")} Example`,
  );
  await seedContacts(workspaceId, names);

  await page.goto("/contacts/lists/new");
  // Error state: no name and nobody picked.
  await page.getByRole("button", { name: "Create list" }).click();
  await expect(page.getByText("Give the list a name.")).toBeVisible();

  const pages = page.getByRole("navigation", { name: "Pages" });
  await page.getByLabel("List name").fill("Openers");
  await page.getByLabel("Dj01 Example").check();
  await expect(page.getByLabel("Dj21 Example")).toHaveCount(0);
  await pages.getByRole("button", { name: "Next" }).click();
  await page.getByLabel("Dj21 Example").check();
  await expect(page.getByText("2 picked")).toBeVisible();
  // Searching from a later page still finds people on an earlier one.
  await page.getByLabel("Search people").fill("dj02");
  await page.getByLabel("Dj02 Example").check();
  await page.getByRole("button", { name: "Create list" }).click();
  await expect(page.getByRole("heading", { name: "openers" })).toBeVisible();
  await expect(page.getByText("3 people", { exact: true })).toBeVisible();
});

test("a list names its last campaign and starts the next one", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const [mara] = await seedContacts(workspaceId, ["Mara Example", "Ines Example"], ["labels"]);
  await seedSender(workspaceId);
  const [trackId] = await seedTracks(workspaceId, ["Night Drive"]);
  const [campaign] = await query<{ id: string }>(
    `insert into campaign (workspace_id, track_id, name, link_expiry_days)
     values ($1, $2, 'Spring promo', 30) returning id`,
    [workspaceId, trackId],
  );
  await query(
    `insert into campaign_recipient (workspace_id, campaign_id, contact_id, channel)
     values ($1, $2, $3, 'email')`,
    [workspaceId, campaign?.id, mara],
  );

  await page.goto("/contacts/lists");
  await expect(page.getByText("Last campaign with these people: Spring promo")).toBeVisible();
  await shot(page, "lists-overview");
  await page.getByRole("link", { name: "labels" }).click();
  await expect(page.getByRole("heading", { name: "labels" })).toBeVisible();
  await shot(page, "list-page");
  await page.getByRole("link", { name: "Send a track to this list" }).click();
  await expect(page.getByText("The people on your list “labels” will be ready")).toBeVisible();
  await page.getByLabel("Campaign name").fill("Summer promo");
  await page.getByRole("button", { name: "Next: pick people" }).click();
  await expect(page).toHaveURL(/\/recipients\?tag=labels(&|$)/);
  await expect(page.getByText("Only people on “labels”")).toBeVisible();
  await expect(page.getByLabel("Ines Example", { exact: true })).toBeVisible();
});

test("lists fit a small phone screen", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const [first] = await seedContacts(
    workspaceId,
    ["Maximiliana Longname-Example", "Ines Example", "Theo Example"],
    ["festival warm-up djs and radio hosts"],
  );
  await query(`update contact set alias = 'DJ Maximiliana', email = $2 where id = $1`, [
    first,
    "maximiliana.longname-booking@example.com",
  ]);
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

  await page.goto("/contacts/lists");
  await expect(page.getByText("3 people")).toBeVisible();
  expect(await fits()).toBe(true);
  await shot(page, "phone-lists-overview");

  await page.getByRole("link", { name: "festival warm-up djs and radio hosts" }).click();
  await expect(page.getByRole("list", { name: "People on this list" })).toBeVisible();
  await page.getByRole("checkbox", { name: "Select Ines Example" }).check();
  await expect(page.getByRole("button", { name: "Remove selected from list" })).toBeVisible();
  expect(await fits()).toBe(true);
  await shot(page, "phone-list-page");
  await shot(page, "phone-list-remove-bar", false);

  await page.goto("/contacts");
  await page.getByRole("checkbox", { name: "Select Theo Example" }).check();
  await expect(page.getByRole("button", { name: "Add to list" })).toBeVisible();
  expect(await fits()).toBe(true);
  await shot(page, "phone-contacts-add-to-list");
  await page.getByLabel("Add to list").selectOption({ label: "New list…" });
  await shot(page, "phone-contacts-add-bar", false);
});

test("without contacts, the lists lead to adding somebody first", async ({ page }) => {
  await signInAsNewMember(page, { ownWorkspace: true });
  await page.goto("/contacts/lists");
  await page.getByRole("link", { name: "Make your first list" }).click();
  await expect(page.getByText("so add somebody first")).toBeVisible();
  await expect(page.getByRole("button", { name: "Create list" })).toHaveCount(0);
  await page.getByRole("link", { name: "Add a contact" }).click();
  await expect(page).toHaveURL(/\/contacts\/new$/);

  await page.goto("/contacts/duplicates");
  await expect(page.getByText("No possible duplicates.")).toBeVisible();
  await expect(page.getByText("These contacts look like the same person")).toHaveCount(0);
});

test("every empty list has one button in its box, to the next step", async ({ page }) => {
  await signInAsNewMember(page, { ownWorkspace: true });
  for (const [path, name, href] of [
    ["/tracks", "Add your first track", "/tracks/new"],
    ["/campaigns", "Start your first campaign", "/campaigns/new"],
    ["/tracks/releases", "Make your first EP or album", "/tracks/releases/new"],
    ["/campaigns/presets", "Make your first preset", "/campaigns/presets/new"],
    ["/campaigns/templates", "Open your campaigns", "/campaigns"],
    ["/campaigns/new", "Add a track", "/tracks/new"],
  ] as const) {
    await page.goto(path);
    const button = page.getByRole("main").getByRole("link", { name });
    await expect(button).toHaveAttribute("href", href);
    await expect(button.locator("..").getByRole("link")).toHaveCount(1);
  }
});
