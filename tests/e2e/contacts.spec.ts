import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { E2E_AVATAR_URL, seedContacts } from "./support/contacts";
import { disclosure, openDisclosure } from "./support/disclosure";
import { canReachDatabase, signInAsNewMember } from "./support/member";

test.skip(
  !canReachDatabase,
  "set E2E_DATABASE_URL and E2E_AUTH_SECRET to the external instance's database and secret",
);

// Fictional people and example.com addresses only (CLAUDE.md §9).

async function createContact(page: Page, fields: Record<string, string>) {
  await page.goto("/contacts/new");
  for (const [label, value] of Object.entries(fields)) {
    await page.getByLabel(label, { exact: true }).fill(value);
  }
  await page.getByRole("button", { name: "Create contact" }).click();
}

test("an artist adds, finds and edits contacts", async ({ page }) => {
  await signInAsNewMember(page, { ownWorkspace: true });
  await page.getByRole("link", { name: "Contacts", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Contacts" })).toBeVisible();

  await createContact(page, { Name: "Mara Example" });
  await expect(
    page.getByRole("alert").filter({
      hasText:
        "Add an email, a SoundCloud profile, a Trackstack inbox, an Instagram handle or a WhatsApp number.",
    }),
  ).toBeVisible();
  await page.getByLabel("Email").fill("not-an-email");
  await page.getByRole("button", { name: "Create contact" }).click();
  await expect(page.getByText("Enter a valid email address.")).toBeVisible();
  // React resets forms after an action; the typed name must survive.
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Mara Example");

  await page.getByLabel("Email").fill("mara@example.com");
  // A number without its country code could be anyone's: the form asks for it.
  await page.getByLabel("WhatsApp number").fill("07700 900123");
  await page.getByRole("button", { name: "Create contact" }).click();
  await expect(
    page.getByText(
      "Add the country of this number, or start with + and the country code, like +44 7700 900123.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(page.getByLabel("WhatsApp number")).toHaveValue("07700 900123");
  await page.getByLabel("Country", { exact: true }).selectOption("GB");
  await page.getByLabel("Lists").fill("Warm, Techno");
  await page.getByRole("button", { name: "Create contact" }).click();
  await expect(page).toHaveURL(/\/contacts\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: "Mara Example" })).toBeVisible();
  await expect(page.getByText("No history with this person yet.")).toBeVisible();
  await expect(page.getByText("WhatsApp +44 7700 900123")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Activity" })).toHaveCount(0);
  await expect(page.getByLabel("Lists")).toBeHidden();
  await openDisclosure(page, "Edit details");
  await expect(page.getByLabel("Lists")).toHaveValue("warm, techno");
  // An error keeps the form open, with what was typed.
  await page.getByLabel("Email", { exact: true }).fill("not-an-email");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Enter a valid email address.")).toBeVisible();
  await expect(page.getByLabel("Email", { exact: true })).toHaveValue("not-an-email");

  await createContact(page, { Name: "Mara Twin", Email: "MARA@example.com" });
  await expect(page.getByText("Another contact already uses this email address.")).toBeVisible();

  await createContact(page, {
    Name: "Theo Example",
    "SoundCloud profile": "https://soundcloud.com/Theo-Example/tracks",
  });
  await expect(page.getByRole("link", { name: "theo-example" })).toHaveAttribute(
    "href",
    "https://soundcloud.com/theo-example",
  );

  await page.goto("/contacts");
  const rows = page.getByRole("row");
  await expect(rows.filter({ hasText: "Mara Example" })).toBeVisible();
  await expect(rows.filter({ hasText: "Theo Example" })).toBeVisible();

  await page.getByLabel("List", { exact: true }).selectOption("techno");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(rows.filter({ hasText: "Mara Example" })).toBeVisible();
  await expect(rows.filter({ hasText: "Theo Example" })).toHaveCount(0);

  await page.getByRole("link", { name: "Clear filters" }).click();
  // The form must empty too, or the next search would filter by the old list again.
  await expect(page).toHaveURL(/\/contacts$/);
  await expect(page.getByLabel("List", { exact: true })).toHaveValue("");
  await page.getByLabel("Search name, email, link or number").fill("7700 900123");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(rows.filter({ hasText: "Theo Example" })).toHaveCount(0);
  await expect(rows.filter({ hasText: "Mara Example" })).toContainText("WhatsApp");
  await page.getByLabel("Search name, email, link or number").fill("theo");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(rows.filter({ hasText: "Theo Example" })).toBeVisible();
  await expect(rows.filter({ hasText: "Mara Example" })).toHaveCount(0);

  await page.getByRole("link", { name: "Clear filters" }).click();
  await expect(page.getByLabel("Search name, email, link or number")).toHaveValue("");
  await page.getByRole("link", { name: "Mara Example" }).click();
  await openDisclosure(page, "Edit details");
  await page.getByLabel("Do not contact").check();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status")).toHaveText("Saved.");
  await page.goto("/contacts");
  await expect(rows.filter({ hasText: "Mara Example" })).toContainText("Do not contact");
});

test("an artist imports contacts from a CSV file", async ({ page }) => {
  await signInAsNewMember(page, { ownWorkspace: true });
  const file = {
    name: "promo-list.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      [
        "First name,Last name,E-mail,Tags",
        "Ines,Example,ines@example.com,house",
        "Kai,Example,kai@example.com,",
        "Nobody,Example,,",
      ].join("\n"),
    ),
  };

  await page.goto("/contacts/import");
  await page.getByRole("button", { name: "Check file" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Choose a CSV file." })).toBeVisible();

  await page.getByLabel("CSV file").setInputFiles(file);
  await page.getByRole("button", { name: "Check file" }).click();
  await expect(page.getByText("2 new contacts")).toBeVisible();
  await expect(page.getByText("1 row with problems")).toBeVisible();
  await expect(
    page.getByText(
      "Contact: Add an email, a SoundCloud profile, a Trackstack inbox, an Instagram handle or a WhatsApp number.",
    ),
  ).toBeVisible();

  await page.getByRole("button", { name: "Import 2 contacts" }).click();
  await expect(page.getByRole("status")).toContainText("Imported 2 contacts. 1 row was skipped.");
  await page.getByRole("link", { name: "View contacts" }).click();
  await expect(page.getByRole("link", { name: "Ines Example" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Kai Example" })).toBeVisible();

  // The same file again: everything is already there.
  await page.goto("/contacts/import");
  await page.getByLabel("CSV file").setInputFiles(file);
  await page.getByRole("button", { name: "Check file" }).click();
  await expect(page.getByText("2 already in your contacts")).toBeVisible();
  await expect(page.getByText("There is nothing new to import in this file.")).toBeVisible();
});

test("an artist downloads the filtered contacts and imports the file again", async ({
  page,
  browser,
}) => {
  await signInAsNewMember(page, { ownWorkspace: true });
  await page.goto("/contacts/import");
  await page.getByLabel("CSV file").setInputFiles({
    name: "promo-list.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      [
        "Name,Email,Lists,Tier,Role",
        "Ines Example,ines@example.com,house,A,DJ",
        "Kai Example,kai@example.com,techno,,Label",
      ].join("\n"),
    ),
  });
  await page.getByRole("button", { name: "Check file" }).click();
  await page.getByRole("button", { name: "Import 2 contacts" }).click();
  await expect(page.getByRole("status")).toContainText("Imported 2 contacts.");

  await page.goto("/contacts");
  await expect(page.getByText("Downloads all 2 contacts")).toBeVisible();
  await page.getByLabel("List", { exact: true }).selectOption("house");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(
    page.getByText("Downloads the 1 contact shown by your filters: list “house”."),
  ).toBeVisible();

  // On a phone the filters fold behind one button; the line still names them.
  await page.setViewportSize({ width: 390, height: 844 });
  const filterButton = page.getByRole("button", { name: "Filter, 1 on" });
  await expect(filterButton.locator("[aria-hidden=true]")).toHaveText("Filter · 1");
  await expect(filterButton).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByLabel("List", { exact: true })).toBeHidden();
  await expect(
    page.getByText("Downloads the 1 contact shown by your filters: list “house”."),
  ).toBeVisible();
  if (process.env.E2E_SHOTS) {
    await page.screenshot({ path: `${process.env.E2E_SHOTS}/contacts-filters-folded-phone.png` });
  }
  await filterButton.click();
  await expect(filterButton).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByLabel("Search name, email, link or number")).toBeFocused();
  await page.getByLabel("Role").selectOption("dj");
  if (process.env.E2E_SHOTS) {
    await page.screenshot({ path: `${process.env.E2E_SHOTS}/contacts-filters-open-phone.png` });
  }
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(
    page.getByText("Downloads the 1 contact shown by your filters: list “house” and role DJ."),
  ).toBeVisible();
  const twoOn = page.getByRole("button", { name: "Filter, 2 on" });
  await twoOn.click();
  await page.keyboard.press("Escape");
  await expect(twoOn).toHaveAttribute("aria-expanded", "false");
  await expect(twoOn).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 900 });
  // From the sm breakpoint up the filters always show and the button is gone.
  await expect(page.getByLabel("List", { exact: true })).toBeVisible();
  await expect(twoOn).toBeHidden();

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download as a spreadsheet" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^contacts-\d{4}-\d{2}-\d{2}\.csv$/);
  const path = await download.path();
  if (!path) throw new Error("contacts CSV download has no local file");
  const csv = await readFile(path, "utf8");
  const [header, row, ...rest] = csv.split("\r\n");
  expect(header).toBe(
    '"Name","Nickname","Role","Email","SoundCloud","Trackstack","Instagram","WhatsApp","Country",' +
      '"Genres","Lists","Priority","Preferred channel","How they take demos","Notes",' +
      '"Do not contact","Opted out","Tell me when they listen"',
  );
  expect(row).toBe(
    '"Ines Example","","dj","ines@example.com","","","","","","","house","A","","","","no","no","no"',
  );
  expect(rest).toEqual([""]);

  // Another artist imports the file: every column but the opt-out status is read.
  const other = await browser.newPage();
  try {
    await signInAsNewMember(other, { ownWorkspace: true });
    await other.goto("/contacts/import");
    await other.getByLabel("CSV file").setInputFiles(path);
    await other.getByRole("button", { name: "Check file" }).click();
    await expect(other.getByText("1 new contact")).toBeVisible();
    await other.getByRole("button", { name: "Import 1 contact" }).click();
    await expect(other.getByRole("status")).toContainText("Imported 1 contact.");
    await other.goto("/contacts");
    await expect(other.getByRole("link", { name: "Ines Example" }).first()).toBeVisible();
  } finally {
    await other.close();
  }
});

test("an artist deletes a contact and their personal data", async ({ page }) => {
  await signInAsNewMember(page, { ownWorkspace: true });
  await createContact(page, { Name: "Lena Example", Email: "lena@example.com" });
  await expect(page.getByRole("heading", { name: "Lena Example" })).toBeVisible();

  await openDisclosure(page, "Delete contact");
  await page.getByRole("button", { name: "Delete contact" }).click();
  await expect(page.getByText("Tick the box to confirm.")).toBeVisible();
  await page.getByLabel("Yes, permanently delete Lena Example").check();
  await page.getByRole("button", { name: "Delete contact" }).click();

  await expect(page).toHaveURL(/\/contacts\?erased=1$/);
  await expect(page.getByRole("status")).toHaveText("The contact was deleted.");
  await expect(page.getByRole("link", { name: "Lena Example" })).toHaveCount(0);
});

// A 1×1 PNG, so the spec never loads anything from SoundCloud's image host.
const PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

test("an artist finds warm contacts and cleans up duplicates", async ({ page }) => {
  await page.route("https://i1.sndcdn.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "image/png", body: PIXEL_PNG }),
  );
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await seedContacts(workspaceId, [
    {
      name: "Avery Quinn",
      email: "avery@example.com",
      soundcloudUrl: "https://soundcloud.com/avery-quinn",
      avatarUrl: E2E_AVATAR_URL,
      genres: ["techno"],
      listenedToTheEnd: true,
    },
    { name: "Kite Runner", email: "kite@example.com", genres: ["house"] },
    { name: "DJ Kite Runner", email: "kite.runner@example.com" },
    { name: "Lumen Example", email: "lumen@example.com" },
    { name: "lumen example", email: "lumen.two@example.com" },
  ]);

  await page.goto("/contacts");
  const avery = page.getByRole("row").filter({ hasText: "Avery Quinn" });
  await expect(avery.getByText("Warm", { exact: true })).toBeVisible();
  await expect(avery.getByText("1 promo · 1 opened")).toBeVisible();
  await expect(
    page.getByRole("row").filter({ hasText: "Lumen Example" }).getByText("opened"),
  ).toHaveCount(0);
  await expect(avery.locator("img")).toHaveAttribute("src", E2E_AVATAR_URL);
  await expect(page.getByText("2 pairs of contacts look like the same person.")).toBeVisible();

  await page.getByLabel("Show").selectOption("1");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByRole("link", { name: "Avery Quinn" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Kite Runner" })).toHaveCount(0);

  await page.goto("/contacts?genre=house");
  await expect(page.getByRole("link", { name: "Kite Runner", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Avery Quinn" })).toHaveCount(0);

  await page.goto("/contacts");
  await page.getByRole("link", { name: "Avery Quinn" }).click();
  const history = page.getByRole("region", { name: "History" });
  await expect(history.getByText("1 sent")).toBeVisible();
  await expect(history.getByText("1 opened · 1 heard to the end")).toBeVisible();

  await page.goto("/contacts");
  await page.getByRole("link", { name: "Review duplicates" }).click();
  await expect(page.getByRole("heading", { name: "Possible duplicates" })).toBeVisible();

  const lumen = page.getByRole("region", {
    name: /Lumen Example and lumen example|lumen example and Lumen Example/,
  });
  await lumen.getByRole("button", { name: "Not the same person" }).click();
  await expect(lumen).toHaveCount(0);

  // Looked at before the merge: the browser keeps that page, with its form closed.
  const kite = page.getByRole("region", { name: /Kite Runner/ });
  await kite.getByRole("link", { name: "Kite Runner", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Kite Runner" })).toBeVisible();
  await expect(disclosure(page, "Edit details")).not.toHaveAttribute("open");
  await page.goBack();

  // Error state: merging needs a choice and a confirmation.
  await kite.getByRole("button", { name: "Merge" }).click();
  await expect(kite.getByText("Pick the contact to keep.")).toBeVisible();
  await kite.getByLabel("Keep Kite Runner (kite@example.com)", { exact: true }).check();
  await kite.getByRole("button", { name: "Merge" }).click();
  await expect(kite.getByText("Tick the box to confirm.")).toBeVisible();
  await kite.getByLabel("Keep Kite Runner (kite@example.com)", { exact: true }).check();
  await kite.getByLabel("Merge them into one contact").check();
  await kite.getByRole("button", { name: "Merge" }).click();

  await expect(page).toHaveURL(/\/contacts\/[0-9a-f-]{36}\?merged=1$/);
  await expect(page.getByText("Contacts merged. Check the details below.")).toBeVisible();
  await expect(disclosure(page, "Edit details")).toHaveAttribute("open", "");
  await expect(page.getByLabel("Email", { exact: true })).toHaveValue("kite@example.com");

  await page.goto("/contacts");
  await expect(page.getByText(/look like the same person|looks like the same person/)).toHaveCount(
    0,
  );
  await expect(page.getByRole("link", { name: /Kite Runner/ })).toHaveCount(1);
});

test("an artist checks a SoundCloud link before saving a contact", async ({ page }) => {
  await signInAsNewMember(page, { ownWorkspace: true });
  await page.goto("/contacts/new");
  // A track link names its uploader, not this person, so it is refused
  // before anything is asked of SoundCloud.
  await page
    .getByLabel("SoundCloud profile")
    .fill("https://soundcloud.com/nova-lights/night-drive");
  await page.getByRole("button", { name: "Check" }).click();
  await expect(
    page.getByText("Use the link to their profile, not to a track, playlist or other page."),
  ).toBeVisible();
});

test("an artist picks the country code for a WhatsApp number", async ({ page }) => {
  await signInAsNewMember(page, { ownWorkspace: true });
  await page.goto("/contacts/new");
  const number = page.getByLabel("WhatsApp number");
  const code = page.getByRole("combobox", { name: /country code/i });
  await page.getByLabel("Name", { exact: true }).fill("Nova Example");

  // With the keyboard alone: open, search, choose.
  await code.focus();
  await page.keyboard.press("Enter");
  const search = page.getByRole("combobox", { name: "Search by country or code" });
  await expect(search).toBeFocused();
  await page.keyboard.type("zzz");
  await expect(page.getByText("No country found.")).toBeVisible();
  await search.fill("united k");
  const options = page.getByRole("listbox").getByRole("option");
  await expect(options).toHaveCount(1);
  await expect(options).toContainText("United Kingdom");
  await page.screenshot({ path: test.info().outputPath("phone-picker.png") });
  await page.keyboard.press("Enter");
  await expect(options).toHaveCount(0);
  await expect(code).toHaveAccessibleName("Country code: United Kingdom +44");
  // The picture is really there: Chrome gives a symbol it cannot find no size.
  const flag = code.locator("use");
  await expect
    .poll(() => flag.evaluate((use) => (use as SVGUseElement).getBBox().width))
    .toBeGreaterThan(0);

  await number.fill("7700 900123");
  await page.getByRole("button", { name: "Create contact" }).click();
  await expect(page.getByText("WhatsApp +44 7700 900123")).toBeVisible();

  // Saved numbers come back split, and a pasted full number moves the country.
  await openDisclosure(page, "Edit details");
  await expect(number).toHaveValue("7700 900123");
  await expect(code).toHaveAccessibleName("Country code: United Kingdom +44");
  await expect(page.getByLabel("Country", { exact: true })).toHaveValue("");
  await number.fill("+1 212 555 0123");
  await expect(number).toHaveValue("212 555 0123");
  await expect(code).toHaveAccessibleName("Country code: United States +1");
  // An error keeps both.
  await page.getByLabel("Email", { exact: true }).fill("not-an-email");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Enter a valid email address.")).toBeVisible();
  await expect(number).toHaveValue("212 555 0123");
  await expect(code).toHaveAccessibleName("Country code: United States +1");
  await page.getByLabel("Email", { exact: true }).fill("");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("WhatsApp +1 212 555 0123")).toBeVisible();

  // The page before stays hidden with a form of its own, so look only in the shown one.
  const codeTaken = page
    .getByRole("group", { name: "How to reach them" })
    .locator('input[name="whatsappCodeTaken"]');
  // Another number over the saved one is not taken for the rest of a +1 number.
  await openDisclosure(page, "Edit details");
  await number.fill("33 6 12 34 56 78");
  await expect(codeTaken).toHaveValue("");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText(/This looks like a number from another country/)).toBeVisible();
  await number.fill("+1 212 555 0123");
  await expect(codeTaken).toHaveValue("on");
  // A correction in it keeps the code.
  await number.press("End");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("4");
  await expect(codeTaken).toHaveValue("on");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("WhatsApp +1 212 555 0124")).toBeVisible();

  // The next contact starts with the country picked last, and fits a phone.
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/contacts/new");
  await expect(code).toHaveAccessibleName("Country code: United States +1");
  // It is kept through an error although nothing was picked here.
  await number.fill("212 555 0124");
  await page.getByRole("button", { name: "Create contact" }).click();
  await expect(page.getByText("This field is required.")).toBeVisible();
  await expect(code).toHaveAccessibleName("Country code: United States +1");
  await expect(number).toHaveValue("212 555 0124");
  // A "+" in front of a number is the start of a code, not a code with the next digits.
  await number.press("Home");
  await page.keyboard.type("+44");
  await expect(number).toHaveValue("+44212 555 0124");
  await expect(code).toHaveAccessibleName("Country code: United States +1");
  await number.press("Tab");
  await expect(number).toHaveValue("212 555 0124");
  await expect(code).toHaveAccessibleName("Country code: United Kingdom +44");
  // Typed key by key, the code goes to the country and still belongs to the rest.
  await number.fill("");
  await number.pressSequentially("+43 2984 30771");
  await expect(number).toHaveValue(/^\s?2984 30771$/);
  await expect(code).toHaveAccessibleName("Country code: Austria +43");
  await expect(codeTaken).toHaveValue("on");
  // As from the clipboard, digits that look like a code stay part of the number.
  await number.fill("+7 495 123 45 67");
  await expect(number).toHaveValue("495 123 45 67");
  await page.getByLabel("Name", { exact: true }).fill("Vera Example");
  await page.getByRole("button", { name: "Create contact" }).click();
  await expect(page.getByText("WhatsApp +7 495 123 45 67")).toBeVisible();
  await page.goto("/contacts/new");
  await expect(code).toHaveAccessibleName("Country code: Russia +7");
  await code.click();
  await expect(options.first()).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("phone-picker-small.png") });
  await page.keyboard.press("Escape");
  await expect(code).toBeFocused();
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(360);
});
