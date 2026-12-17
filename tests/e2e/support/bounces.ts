import { Pool } from "pg";
import { E2E_DATABASE_URL } from "../config";
import { seedSentCampaign } from "./replies";

/**
 * A sent campaign where Ines's email came back because the address does
 * not exist, as the bounce check records it. Fictional people only.
 */
export async function seedBouncedCampaign(
  workspaceId: string,
): Promise<{ campaignId: string; contactId: string }> {
  const { campaignId } = await seedSentCampaign(workspaceId);
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    const bouncedAt = new Date(Date.now() - 30 * 60 * 1000);
    const { rows } = await pool.query<{ contact_id: string }>(
      `update message m
         set bounced_at = $3, bounce_reason = 'address_unknown', bounce_status = '5.1.1'
       from campaign_recipient cr
       join contact c on c.id = cr.contact_id and c.workspace_id = cr.workspace_id
       where m.workspace_id = $1 and cr.id = m.campaign_recipient_id
         and cr.workspace_id = m.workspace_id and cr.campaign_id = $2
         and c.name = 'Ines Example'
       returning cr.contact_id`,
      [workspaceId, campaignId, bouncedAt],
    );
    const contactId = rows[0]?.contact_id;
    if (!contactId) throw new Error("bounce fixture update matched no message");
    await pool.query(
      `update contact set email_bounced_at = $3 where workspace_id = $1 and id = $2`,
      [workspaceId, contactId, bouncedAt],
    );
    return { campaignId, contactId };
  } finally {
    await pool.end();
  }
}
