import { expect, test, type Page } from "@playwright/test";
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
  await signInAsNewMember(page);
  await page.getByRole("link", { name: "Contacts", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Contacts" })).toBeVisible();

  await createContact(page, { Name: "Mara Example" });
  await expect(
    page.getByRole("alert").filter({
      hasText: "Add an email, a SoundCloud profile or a Trackstack inbox.",
    }),
  ).toBeVisible();
  await page.getByLabel("Email").fill("not-an-email");
  await page.getByRole("button", { name: "Create contact" }).click();
  await expect(page.getByText("Enter a valid email address.")).toBeVisible();
  // React resets forms after an action; the typed name must survive.
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Mara Example");

  await page.getByLabel("Email").fill("mara@example.com");
  await page.getByLabel("Lists").fill("Warm, Techno");
  await page.getByRole("button", { name: "Create contact" }).click();
  await expect(page).toHaveURL(/\/contacts\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: "Mara Example" })).toBeVisible();
  await expect(page.getByLabel("Lists")).toHaveValue("warm, techno");

  await createContact(page, { Name: "Mara Twin", Email: "MARA@example.com" });
  await expect(page.getByText("Another contact already uses this email address.")).toBeVisible();

  await createContact(page, {
    Name: "Theo Example",
    "SoundCloud profile": "https://soundcloud.com/Theo-Example/tracks",
  });
  await expect(page.getByLabel("SoundCloud profile")).toHaveValue(
    "https://soundcloud.com/theo-example",
  );

  await page.goto("/contacts");
  const rows = page.getByRole("row");
  await expect(rows.filter({ hasText: "Mara Example" })).toBeVisible();
  await expect(rows.filter({ hasText: "Theo Example" })).toBeVisible();

  await page.getByLabel("List").selectOption("techno");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(rows.filter({ hasText: "Mara Example" })).toBeVisible();
  await expect(rows.filter({ hasText: "Theo Example" })).toHaveCount(0);

  await page.getByRole("link", { name: "Clear filters" }).click();
  // Typing before the cleared page loads would submit the old list filter too.
  await expect(page).toHaveURL(/\/contacts$/);
  await page.getByLabel("Search by name, email or link").fill("theo");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(rows.filter({ hasText: "Theo Example" })).toBeVisible();
  await expect(rows.filter({ hasText: "Mara Example" })).toHaveCount(0);

  await page.getByRole("link", { name: "Clear filters" }).click();
  await page.getByRole("link", { name: "Mara Example" }).click();
  await page.getByLabel("Do not contact").check();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status")).toHaveText("Saved.");
  await page.goto("/contacts");
  await expect(rows.filter({ hasText: "Mara Example" })).toContainText("Do not contact");
});

test("an artist imports contacts from a CSV file", async ({ page }) => {
  await signInAsNewMember(page);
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
    page.getByText("Contact: Add an email, a SoundCloud profile or a Trackstack inbox."),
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

test("an artist deletes a contact and their personal data", async ({ page }) => {
  await signInAsNewMember(page);
  await createContact(page, { Name: "Lena Example", Email: "lena@example.com" });
  await expect(page.getByRole("heading", { name: "Lena Example" })).toBeVisible();

  await page.getByRole("button", { name: "Delete contact" }).click();
  await expect(page.getByText("Tick the box to confirm.")).toBeVisible();
  await page.getByLabel("Yes, permanently delete Lena Example").check();
  await page.getByRole("button", { name: "Delete contact" }).click();

  await expect(page).toHaveURL(/\/contacts\?erased=1$/);
  await expect(page.getByRole("status")).toHaveText(
    "The contact and their personal data were deleted.",
  );
  await expect(page.getByRole("link", { name: "Lena Example" })).toHaveCount(0);
});
