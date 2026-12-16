import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { E2E_DATABASE_URL } from "../config";

// Fictional data only: example.com addresses and made-up names (CLAUDE.md §9).

/**
 * A campaign with two delivered emails, written the way the send job leaves
 * them, and one reply detected in the inbox for the first.
 */
export async function seedSentCampaign(workspaceId: string): Promise<{ campaignId: string }> {
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  const client = await pool.connect();
  const one = async (sql: string, values: unknown[]) => {
    const result = await client.query<{ id: string }>(sql, values);
    const id = result.rows[0]?.id;
    if (!id) throw new Error("insert returned no row");
    return id;
  };
  try {
    await client.query("begin");
    const trackId = await one(
      `insert into track (workspace_id, title) values ($1, 'Night Drive') returning id`,
      [workspaceId],
    );
    const campaignId = await one(
      `insert into campaign (workspace_id, track_id, name, link_expiry_days,
         subject_template, body_template)
       values ($1, $2, 'Night Drive promo', 30, 'Night Drive', 'Hi {{listen_link}}') returning id`,
      [workspaceId, trackId],
    );
    const sentAt = new Date(Date.now() - 60 * 60 * 1000);
    const messages: string[] = [];
    for (const name of ["Mara Example", "Ines Example"]) {
      const email = `${name.split(" ")[0]?.toLowerCase()}-${randomUUID()}@example.com`;
      const contactId = await one(
        `insert into contact (workspace_id, name, email, email_normalized)
           values ($1, $2, $3, $3) returning id`,
        [workspaceId, name, email],
      );
      const recipientId = await one(
        `insert into campaign_recipient (workspace_id, campaign_id, contact_id, channel,
           display_name_snapshot)
           values ($1, $2, $3, 'email', $4) returning id`,
        [workspaceId, campaignId, contactId, name],
      );
      const messageId = randomUUID();
      await one(
        `insert into message (id, workspace_id, campaign_recipient_id, to_address, subject, body,
           state, approved_at, queued_at, sent_at, attempts, smtp_message_id)
           values ($1, $2, $3, $4, 'Night Drive', 'Hi {{listen_link}}',
             'sent', $5, $5, $5, 1, $6) returning id`,
        [messageId, workspaceId, recipientId, email, sentAt, `<${messageId}@example.com>`],
      );
      messages.push(messageId);
    }
    await one(
      `insert into reply (workspace_id, message_id, source, received_at, snippet,
         reply_message_id, imap_uid)
         values ($1, $2, 'imap', $3, 'Love it, playing it Saturday!', $4, 7) returning id`,
      [workspaceId, messages[0], new Date(), `<${randomUUID()}@example.com>`],
    );
    await client.query("commit");
    return { campaignId };
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}
