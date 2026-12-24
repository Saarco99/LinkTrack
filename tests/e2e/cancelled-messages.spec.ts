import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import { E2E_DATABASE_URL } from "./config";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { seedSentCampaign } from "./support/replies";

test.skip(
  !canReachDatabase || !!process.env.E2E_EXTERNAL_BASE_URL,
  "needs the suite's isolated database to seed cancelled messages",
);

test("the review step gives the right reason and colour for each cancelled message", async ({
  page,
}, testInfo) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const { campaignId } = await seedSentCampaign(workspaceId);
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  const cancel = (name: string, code: string) =>
    pool.query(
      `update message m set state = 'cancelled', sent_at = null, error_code = $3
         from campaign_recipient cr
        where cr.id = m.campaign_recipient_id and m.workspace_id = $1
          and cr.display_name_snapshot = $2`,
      [workspaceId, name, code],
    );
  const mara = page.getByRole("article", { name: /Mara Example/ });
  const ines = page.getByRole("article", { name: /Ines Example/ });
  const needsLook = page.getByRole("button", { name: /needs? a look/ });
  try {
    // The person opted out: a warning, with the reason.
    await cancel("Mara Example", "opted_out");
    // Not needed any more, often because they listened: a plain note.
    await cancel("Ines Example", "follow_up_not_needed");
    await page.goto(`/campaigns/${campaignId}/review`);
    await expect(mara.getByText("Cancelled: this person opted out.")).toBeVisible();
    await expect(needsLook).toHaveText(/1/);
    const note = ines.getByText(/^Not sent: they opened your track, replied or lost access/);
    await expect(note).toBeVisible();
    await expect(note).toHaveClass(/text-muted-foreground/);
    if (process.env.CAPTURE_SCREENSHOTS === "1") {
      await page.screenshot({ path: testInfo.outputPath("cancelled.png"), fullPage: true });
    }

    // Cancelled by the artist after an attempt that timed out: no reason to show.
    await cancel("Mara Example", "timeout");
    await page.reload();
    await expect(mara.getByText("Cancelled", { exact: true })).toBeVisible();
    await expect(mara.getByText(/not sent/i)).toHaveCount(0);
    await expect(needsLook).toHaveCount(0);
  } finally {
    await pool.end();
  }
});
