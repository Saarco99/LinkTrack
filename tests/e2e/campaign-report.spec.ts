import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { seedCampaignReport, seedReportFeedback } from "./support/campaign-report";

test.skip(
  !canReachDatabase,
  "set E2E_DATABASE_URL and E2E_AUTH_SECRET to the external instance's database and secret",
);

test("campaign review shows the funnel and exports recipient outcomes", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const { campaignId } = await seedCampaignReport(workspaceId);
  await seedReportFeedback(workspaceId);

  await page.goto(`/campaigns/${campaignId}/review`);
  const report = page.getByRole("region", { name: "Campaign results" });
  await expect(report).toBeVisible();
  await expect(report.getByRole("progressbar", { name: "Sent" })).toHaveAttribute(
    "aria-valuenow",
    "2",
  );
  await expect(report.getByRole("progressbar", { name: "Opened the link" })).toHaveAttribute(
    "aria-valuenow",
    "1",
  );
  await expect(report.getByRole("progressbar", { name: "Played" })).toHaveAttribute(
    "aria-valuenow",
    "1",
  );
  await expect(report.getByRole("progressbar", { name: "Listened to the end" })).toHaveAttribute(
    "aria-valuenow",
    "1",
  );
  await expect(report.getByRole("progressbar", { name: "Gave feedback" })).toHaveAttribute(
    "aria-valuenow",
    "2",
  );
  await expect(report.getByRole("progressbar", { name: "Replied" })).toHaveAttribute(
    "aria-valuenow",
    "1",
  );

  await expect(report.getByRole("progressbar", { name: "Downloaded" })).toHaveAttribute(
    "aria-valuenow",
    "1",
  );

  // What people wrote, with the question when it was not the usual one.
  const wrote = report.getByRole("region", { name: "What people wrote" });
  const mara = wrote.getByRole("listitem").filter({ hasText: "Mara Example" });
  await expect(mara).toContainText("Did it work in your set?");
  await expect(mara).toContainText("Opened my Saturday set with it.");
  await expect(mara).toContainText("Preferred version: Dub Mix");
  await expect(wrote.getByRole("listitem").filter({ hasText: "Ines Example" })).toContainText(
    "Keep this between us.",
  );

  const downloadPromise = page.waitForEvent("download");
  await report.getByRole("link", { name: "Download as a spreadsheet" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe(`campaign-${campaignId}-report.csv`);
  const path = await download.path();
  if (!path) throw new Error("campaign CSV download has no local file");
  const csv = await readFile(path, "utf8");
  expect(csv).toContain('"Night Drive promo","Night Drive (Extended Mix)","Mara Example"');
  expect(csv).toContain('"Mara Example","Sent"');
  expect(csv).toContain('"Dub Mix","Did it work in your set?","Opened my Saturday set with it."');
  expect(csv).not.toContain("@example.com");
});
