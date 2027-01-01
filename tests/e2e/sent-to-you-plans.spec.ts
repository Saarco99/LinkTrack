import { expect, test } from "@playwright/test";
import { seedListenLinkForTrack } from "./support/listening";
import { queryMail } from "./support/mail-database";
import { signInAsNewMember } from "./support/member";
import { shoot } from "./support/screens";
import { emailWasSent } from "./support/sent-to-you";

// Runs against the second instance (playwright.config.ts), which has plans, the
// pool, and "Sent to you" for every artist with Pro. Fictional people only.

test("it comes with Pro, beside the messages, and Basic says nothing of what waits", async ({
  page,
}) => {
  const place = { secondInstance: true };
  const sender = await signInAsNewMember(page, { ...place, ownWorkspace: true });
  const [track] = await queryMail<{ id: string }>(
    "insert into track (workspace_id, title) values ($1, 'Night Drive') returning id",
    [sender.workspaceId],
  );
  const { linkId } = await seedListenLinkForTrack(sender.workspaceId, track!.id, {}, place);
  await page.context().clearCookies();

  const { email, workspaceId } = await signInAsNewMember(page, {
    ...place,
    ownWorkspace: true,
    emailVerified: true,
  });
  await emailWasSent(linkId, email, place);
  const list = "/pool/inbox?show=sent";
  await page.goto(list);
  await expect(page.getByText("With Pro or Max, every promo")).toBeVisible();
  await expect(page.getByRole("link", { name: "See the plans" })).toBeVisible();
  await expect(page.getByText("Night Drive")).toHaveCount(0);
  const tab = page.getByRole("link", { name: "Sent to you" });
  await expect(tab).toHaveCount(0);
  await shoot(page, "basic");

  await queryMail(
    "insert into workspace_plan_grant (workspace_id, plan, note) values ($1, 'pro', 'Test')",
    [workspaceId],
  );
  // A notification about a message leads to the messages, as before.
  await page.goto("/pool/inbox");
  await expect(page.getByText("No messages yet.")).toBeVisible();
  await tab.click();
  await expect(tab).toHaveAttribute("aria-current", "page");
  await shoot(page, "pro");
  // There is nothing to play in this one, so its page opens.
  await page.getByRole("link", { name: "Night Drive" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Night Drive");
});
