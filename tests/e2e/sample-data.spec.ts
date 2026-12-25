import { expect, test, type Page } from "@playwright/test";
import { Pool } from "pg";
import { E2E_DATABASE_URL } from "./config";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { openDisclosure } from "./support/disclosure";

test.skip(
  !canReachDatabase || !!process.env.E2E_EXTERNAL_BASE_URL,
  "needs the suite's isolated database for a workspace with nothing in it",
);

const banner = (page: Page) => page.getByRole("region", { name: "You’re looking at sample data" });

async function showSampleData(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Show me sample data" }).click();
  await expect(banner(page)).toBeVisible();
}

test("a new artist looks around with sample data, then removes it in one click", async ({
  page,
}) => {
  await signInAsNewMember(page, { ownWorkspace: true });
  await showSampleData(page);

  // Home: the card is gone, activity shows, and the guide still asks for the artist's own work.
  await expect(page.getByRole("heading", { name: "See it with sample data" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Latest activity" })).toBeVisible();
  await expect(page.getByText("0 of 5 steps done")).toBeVisible();
  // Every square says where its number comes from.
  await page.getByRole("button", { name: "Edit squares" }).click();
  await page.getByLabel("Square 4").selectOption("Contacts");
  await page.getByRole("button", { name: "Save squares" }).click();
  const contactsSquare = page.getByRole("main").getByRole("link", { name: /\d+\s*contacts/ });
  await expect(contactsSquare).toContainText("Sample");
  await expect(contactsSquare).toContainText("8");
  const numbers = page.getByRole("region", { name: "Overview" });

  await page.goto("/sent");
  await expect(banner(page)).toBeVisible();
  await expect(page.getByRole("article").filter({ hasText: "Mara Quell" })).toContainText("Sample");
  await expect(numbers.getByText("Sample", { exact: true })).toBeVisible();

  // The campaign opens on its report, with nothing to approve, test or run again.
  await page.goto("/campaigns");
  await page.getByRole("link", { name: "Night Signal: first listeners" }).first().click();
  await expect(page).toHaveURL(/\/review$/);
  await expect(page.getByText("This is a sample campaign")).toBeVisible();
  await page.getByRole("button", { name: "Open all" }).click();
  await expect(page.getByTestId("message-preview").first()).toBeVisible();
  for (const name of [/Approve/, /Copy/, /as replied/, /Send this message/, /Edit/]) {
    await expect(page.getByRole("button", { name })).toHaveCount(0);
  }
  await expect(page.getByRole("article", { name: /Juno Achterberg/ })).toContainText("Opted out");
  await page.goto(page.url().replace("/review", "/recipients"));
  await expect(page).toHaveURL(/\/review$/);

  await page.goto("/contacts");
  await page.getByRole("link", { name: "Mara Quell" }).first().click();
  await expect(page.getByText("This is a made-up person")).toBeVisible();
  const activity = await openDisclosure(page, "Activity");
  await expect(activity.getByText("Listened to the end", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save changes" })).toHaveCount(0);

  await page.goto("/tracks");
  await page.getByRole("link", { name: /Night Signal/ }).click();
  await expect(page.getByText("This is a sample track")).toBeVisible();

  // The artist's own track lives alongside and survives the removal.
  await page.goto("/tracks/new");
  await page.getByLabel("Title").fill("Harbour Lights");
  await page.getByRole("button", { name: "Create track" }).click();
  await expect(page.getByRole("heading", { name: "Harbour Lights" })).toBeVisible();

  // From here Home counts only the artist's own: one track, no contacts.
  await page.goto("/dashboard");
  await expect(contactsSquare).toContainText("0");
  await expect(contactsSquare).not.toContainText("Sample");
  await page.getByRole("button", { name: "Remove sample data" }).click();
  await expect(banner(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Latest activity" })).toHaveCount(0);
  // There is a real track now, so the offer does not come back.
  await expect(page.getByRole("heading", { name: "See it with sample data" })).toHaveCount(0);

  await page.goto("/tracks");
  await expect(page.getByRole("link", { name: "Harbour Lights" })).toBeVisible();
  await expect(page.getByText("Night Signal")).toHaveCount(0);
  await page.goto("/contacts");
  await expect(page.getByText("Mara Quell")).toHaveCount(0);
});

test("says why when the workspace got a track in another tab", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    await pool.query("insert into track (workspace_id, title) values ($1, 'Harbour Lights')", [
      workspaceId,
    ]);
  } finally {
    await pool.end();
  }
  await page.getByRole("button", { name: "Show me sample data" }).click();
  await expect(
    page.getByText("Sample data can only be added before your first track or campaign."),
  ).toBeVisible();
  await expect(banner(page)).toHaveCount(0);
});
