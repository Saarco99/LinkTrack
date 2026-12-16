import { expect, test } from "@playwright/test";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { seedSentDashboard } from "./support/sent";

test.skip(
  !canReachDatabase || !!process.env.E2E_EXTERNAL_BASE_URL,
  "needs the suite's isolated database to seed sent-message outcomes",
);

test("Sent shows campaign results, filters, failure actions and contact activity", async ({
  page,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await seedSentDashboard(workspaceId);

  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "Latest activity" })).toBeVisible();
  await expect(page.getByRole("link", { name: "View Sent" })).toBeVisible();

  await page.goto("/sent");
  await expect(page.getByRole("heading", { name: "Sent", exact: true })).toBeVisible();
  await expect(page.getByText("Sent · 7 days").locator("..")).toContainText("2");
  await expect(page.getByText("Opened the link").last()).toBeVisible();
  await page.getByLabel("Campaign").selectOption({ label: "Night Drive promo" });
  await page.getByLabel("Track").selectOption({ label: "Night Drive" });
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByRole("article")).toHaveCount(3);

  const mara = page.getByRole("article").filter({ hasText: "Mara Example" });
  await expect(mara).toContainText("Night Drive");
  await expect(mara).toContainText("4/5");
  await expect(mara).toContainText("Love it, playing it Saturday!");
  await expect(mara.getByText("How much they heard")).toBeVisible();
  await expect(mara.getByText("To the end")).toBeVisible();
  await expect(mara.getByText("Downloads")).toBeVisible();
  // No listening link that allows downloads: no count that could only be 0.
  const ines = page.getByRole("article").filter({ hasText: "Ines Example" });
  await expect(ines.getByText("Opened the link")).toBeVisible();
  await expect(ines.getByText("Downloads")).toHaveCount(0);
  await mara.getByRole("link", { name: "Mara Example" }).click();
  await expect(page.getByRole("heading", { name: "Contact timeline" })).toBeVisible();
  await expect(page.getByText("Opened the private link")).toBeVisible();
  await page.goto("/sent");

  await page.getByLabel("Result").selectOption("not_opened");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(page.getByRole("article")).toContainText("Ines Example");

  await page.getByLabel("Result").selectOption("played");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(page.getByRole("article")).toContainText("Mara Example");

  await page.getByLabel("State").selectOption("failed");
  await page.getByLabel("Result").selectOption("");
  await page.getByRole("button", { name: "Apply" }).click();
  const failed = page.getByRole("article");
  await expect(failed).toHaveCount(1);
  await expect(failed).toContainText("Failed");
  await expect(failed).toContainText("connection broke while this email was going out");
  await expect(failed.getByRole("button", { name: "It’s in my Sent folder" })).toBeVisible();
  await expect(failed.getByRole("button", { name: "Back to draft" })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/sent");
  await expect(page.getByRole("heading", { name: "Sent", exact: true })).toBeVisible();
  await expect(page.getByLabel("Result")).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(3);
});
