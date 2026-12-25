import { expect, test } from "@playwright/test";
import { seedBouncedCampaign } from "./support/bounces";
import { openDisclosure } from "./support/disclosure";
import { canReachDatabase, signInAsNewMember } from "./support/member";

test.skip(
  !canReachDatabase || !!process.env.E2E_EXTERNAL_BASE_URL,
  "needs the suite's isolated database to seed a bounce report",
);

test("a bounced email shows on Sent, the campaign and the contact, in plain words", async ({
  page,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const { campaignId } = await seedBouncedCampaign(workspaceId);

  await page.goto(`/campaigns/${campaignId}/review`);
  await expect(page.getByText("1 email came back undelivered.")).toBeVisible();
  await page.getByRole("link", { name: "See which and why" }).click();

  await expect(page).toHaveURL(/\/sent\?.*result=bounced/);
  await expect(page.getByRole("combobox", { name: "Result" })).toHaveValue("bounced");
  const bounced = page.getByRole("article");
  await expect(bounced).toHaveCount(1);
  await expect(bounced).toContainText("Ines Example");
  await expect(bounced.getByText("Bounced", { exact: true })).toBeVisible();
  await expect(bounced).toContainText("The email came back: this address does not exist.");

  await bounced.getByRole("link", { name: "Change the address" }).click();
  await expect(page.getByText(/came back on .* because this address does not exist/)).toBeVisible();
  await expect(
    page
      .getByRole("region", { name: "History" })
      .getByText("Email came back: Address does not exist")
      .first(),
  ).toBeVisible();
  // The form the link promises is open; the list of what happened opens on a press.
  await expect(page.getByLabel("Email", { exact: true })).toBeInViewport();
  const activity = await openDisclosure(page, "Activity");
  await expect(activity.getByText("Email came back: Address does not exist")).toBeVisible();

  // Only the email that came back is marked.
  await page.goto("/sent");
  const mara = page.getByRole("article").filter({ hasText: "Mara Example" });
  await expect(mara.getByText("Bounced", { exact: true })).toHaveCount(0);
});
