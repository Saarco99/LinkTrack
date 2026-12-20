import { expect, test } from "@playwright/test";
import { openMessage } from "./support/campaign-review";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { seedSentCampaign } from "./support/replies";

test.skip(
  !canReachDatabase,
  "set E2E_DATABASE_URL and E2E_AUTH_SECRET to the external instance's database and secret",
);

test("the artist sees who replied and logs a reply by hand", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const { campaignId } = await seedSentCampaign(workspaceId);
  await page.goto(`/campaigns/${campaignId}/review`);

  const sending = page.getByRole("region", { name: "Sending" });
  await expect(sending.getByRole("status")).toHaveText("2 sent, 0 waiting to send.");

  const mara = await openMessage(page, "Mara Example");
  await expect(mara.getByText("Replied", { exact: true })).toBeVisible();
  await expect(mara.getByText("“Love it, playing it Saturday!”")).toBeVisible();
  await expect(mara.getByRole("button", { name: /Mark .* as replied/ })).toHaveCount(0);

  const ines = await openMessage(page, "Ines Example");
  await expect(ines.getByText("Replied", { exact: true })).toHaveCount(0);
  await ines.getByRole("button", { name: "Mark Ines Example as replied" }).click();
  await expect(ines.getByText("Replied", { exact: true })).toBeVisible();
  await expect(ines.getByText(/^Marked as replied /)).toBeVisible();
});
