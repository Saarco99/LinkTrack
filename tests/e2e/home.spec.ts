import { expect, test } from "@playwright/test";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { seedSentDashboard } from "./support/sent";

test.skip(
  !canReachDatabase || !!process.env.E2E_EXTERNAL_BASE_URL,
  "needs the suite's isolated database to verify first-send progress",
);

test("the first-track guide links to each step and hides after the first sent message", async ({
  page,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });

  await expect(page.getByRole("heading", { name: "Send your first track" })).toBeVisible();
  await expect(page.getByText("0 of 5 steps done")).toBeVisible();
  await expect(page.getByRole("link", { name: "Add track" })).toHaveAttribute(
    "href",
    "/tracks/new",
  );
  await expect(page.getByRole("link", { name: "Connect email" })).toHaveAttribute(
    "href",
    "/settings/email",
  );
  await expect(page.getByRole("link", { name: "Add a person" })).toHaveAttribute(
    "href",
    "/contacts/new",
  );
  await expect(page.getByRole("link", { name: "Write message" })).toHaveAttribute(
    "href",
    "/campaigns/new",
  );
  await expect(page.getByRole("link", { name: "Review and send" })).toHaveAttribute(
    "href",
    "/campaigns/new",
  );

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("heading", { name: "Send your first track" }).scrollIntoViewIfNeeded();
  await expect(page.getByRole("link", { name: "Add track" })).toBeVisible();

  await seedSentDashboard(workspaceId);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Send your first track" })).toHaveCount(0);
});
