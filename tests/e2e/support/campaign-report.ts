import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { E2E_DATABASE_URL } from "../config";

/** Seeds fictional sent messages and first-party results for the campaign report. */
export async function seedCampaignReport(
  workspaceId: string,
): Promise<{ campaignId: string; trackId: string }> {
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
      `insert into track (workspace_id, title, version)
       values ($1, 'Night Drive', 'Extended Mix') returning id`,
      [workspaceId],
    );
    const campaignId = await one(
      `insert into campaign (workspace_id, track_id, name, link_expiry_days, subject_template,
         body_template, status)
       values ($1, $2, 'Night Drive promo', 30, 'A track for you', 'Hi {{listen_link}}',
         'completed') returning id`,
      [workspaceId, trackId],
    );
    const sentAt = new Date(Date.now() - 60 * 60 * 1000);
    for (const [name, hasActivity] of [
      ["Mara Example", true],
      ["Ines Example", false],
    ] as const) {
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
         values ($1, $2, $3, $4, 'A track for you', 'Hi {{listen_link}}', 'sent', $5, $5, $5, 1,
           $6) returning id`,
        [messageId, workspaceId, recipientId, email, sentAt, `<${messageId}@example.com>`],
      );
      const linkValues = hasActivity ? [sentAt, 2, 100, sentAt, 1] : [null, 0, 0, null, 0];
      const linkId = await one(
        `insert into listen_link (workspace_id, campaign_recipient_id, first_viewed_at, plays,
           max_depth_percent, completed_at, downloads)
         values ($1, $2, $3, $4, $5, $6, $7) returning id`,
        [workspaceId, recipientId, ...linkValues],
      );
      if (hasActivity) {
        await client.query(
          `insert into feedback (workspace_id, listen_link_id, rating, will_play)
           values ($1, $2, 5, 'yes')`,
          [workspaceId, linkId],
        );
        await one(
          `insert into reply (workspace_id, message_id, source, received_at, snippet,
             reply_message_id, imap_uid)
           values ($1, $2, 'manual', $3, 'Playing this at the weekend!', $4, 9) returning id`,
          [workspaceId, messageId, sentAt, `<${randomUUID()}@example.com>`],
        );
      }
    }
    await client.query("commit");
    return { campaignId, trackId };
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

/**
 * Mara's feedback gets a comment, the question it answered, a preferred
 * version and her consent to be credited; Ines gives
 * private feedback that no shared report may show.
 */
export async function seedReportFeedback(workspaceId: string): Promise<void> {
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    await pool.query(
      `update feedback set comment = 'Opened my Saturday set with it.', comment_question = 'Did it work in your set?', preferred_version = 'Dub Mix',
         public_credit = true, public_quote = true,
         credit_name = 'DJ Mara' where workspace_id = $1`,
      [workspaceId],
    );
    await pool.query(
      `insert into feedback (workspace_id, listen_link_id, rating, will_play, comment)
       select l.workspace_id, l.id, 3, 'yes', 'Keep this between us.'
       from listen_link l where l.workspace_id = $1 and l.plays = 0`,
      [workspaceId],
    );
  } finally {
    await pool.end();
  }
}
