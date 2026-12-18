import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import { E2E_DATABASE_URL } from "./config";
import { canReachDatabase, signInAsNewMember } from "./support/member";

test.skip(
  !canReachDatabase,
  "set E2E_DATABASE_URL and E2E_AUTH_SECRET to the external instance's database and secret",
);

// Fictional people and example.com addresses only (CLAUDE.md §9).

async function seedContacts(workspaceId: string, names: string[]) {
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    for (const name of names) {
      const email = `${name.split(" ")[0]?.toLowerCase()}@example.com`;
      await pool.query(
        `insert into contact (workspace_id, name, email, email_normalized) values ($1, $2, $3, $3)`,
        [workspaceId, name, email],
      );
    }
  } finally {
    await pool.end();
  }
}

test("an artist groups contacts in lists", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await seedContacts(workspaceId, ["Mara Example", "Ines Example", "Theo Example"]);

  await page.goto("/contacts");
  await page.getByRole("link", { name: "Lists", exact: true }).click();
  await expect(page.getByText("No lists yet.", { exact: false })).toBeVisible();
  await page.getByRole("link", { name: "New list" }).click();

  // Error state: no name and nobody picked.
  await page.getByRole("button", { name: "Create list" }).click();
  await expect(page.getByText("Give the list a name.")).toBeVisible();

  await page.getByLabel("List name").fill("Techno DJs");
  await page.getByLabel("Search people").fill("mara");
  await page.getByLabel("Mara Example").check();
  await page.getByLabel("Search people").fill("");
  await page.getByLabel("Ines Example").check();
  await page.getByRole("button", { name: "Create list" }).click();
  await expect(page.getByRole("heading", { name: "techno djs" })).toBeVisible();
  await expect(page.getByText("On this list (2)")).toBeVisible();

  const onList = page.getByRole("group", { name: "On this list (2)" });
  await onList.getByLabel("Ines Example").check();
  await page.getByRole("button", { name: "Remove selected from list" }).click();
  await expect(page.getByText("On this list (1)")).toBeVisible();

  const toAdd = page.getByRole("group", { name: "Add people" });
  await toAdd.getByLabel("Theo Example").check();
  await page.getByRole("button", { name: "Add selected to list" }).click();
  await expect(page.getByText("On this list (2)")).toBeVisible();

  await page.getByLabel("Name", { exact: true }).fill("Warm-up DJs");
  await page.getByRole("button", { name: "Rename" }).click();
  await expect(page.getByRole("heading", { name: "warm-up djs" })).toBeVisible();

  await page.getByRole("link", { name: "All lists" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "warm-up djs" })).toContainText(
    "2 people",
  );
  await page.getByRole("link", { name: "warm-up djs" }).click();
  await page.getByRole("button", { name: "Delete list" }).click();
  await expect(page.getByText("List deleted.", { exact: false })).toBeVisible();
});

test("long lists of people come in pages, and choices survive a page change", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const names = Array.from(
    { length: 55 },
    (_, index) => `Dj${String(index + 1).padStart(2, "0")} Example`,
  );
  await seedContacts(workspaceId, names);

  await page.goto("/contacts");
  const pages = page.getByRole("navigation", { name: "Pages" });
  await expect(page.getByRole("link", { name: "Dj50 Example" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Dj51 Example" })).toHaveCount(0);
  await expect(pages).toContainText("1–50 of 55");
  await pages.getByRole("link", { name: "Next" }).click();
  await expect(page.getByRole("link", { name: "Dj51 Example" })).toBeVisible();
  await expect(pages).toContainText("51–55 of 55");

  await page.goto("/contacts/lists/new");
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
  await expect(page.getByText("On this list (3)")).toBeVisible();
});
