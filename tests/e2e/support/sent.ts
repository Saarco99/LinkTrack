import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { E2E_DATABASE_URL } from "../config";
import { seedSentCampaign } from "./replies";

/** Sent results and one uncertain failed delivery for the Sent-page E2E. */
export async function seedSentDashboard(workspaceId: string): Promise<void> {
  const { campaignId } = await seedSentCampaign(workspaceId);
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  const client = await pool.connect();
  try {
    await client.query("begin");
    const { rows } = await client.query<{
      recipient_id: string;
      name: string;
    }>(
      `select cr.id as recipient_id, c.name
       from campaign_recipient cr
       join contact c on c.id = cr.contact_id and c.workspace_id = cr.workspace_id
       where cr.workspace_id = $1 and cr.campaign_id = $2
       order by c.name`,
      [workspaceId, campaignId],
    );
    const mara = rows.find((row) => row.name === "Mara Example");
    const ines = rows.find((row) => row.name === "Ines Example");
    if (!mara || !ines) throw new Error("sent message fixtures are missing");

    const now = new Date();
    const sessionId = randomUUID();
    const [link] = (
      await client.query<{ id: string }>(
        `insert into listen_link (workspace_id, campaign_recipient_id, first_viewed_at,
           sessions, plays, max_depth_percent, listened_ms, completed_at, downloads)
         values ($1, $2, $3, 1, 1, 100, 180000, $3, 1) returning id`,
        [workspaceId, mara.recipient_id, now],
      )
    ).rows;
    if (!link) throw new Error("listening link fixture insert returned no row");
    await client.query(
      `insert into listen_session (id, workspace_id, listen_link_id, started_at, ua_class)
       values ($1, $2, $3, $4, 'desktop')`,
      [sessionId, workspaceId, link.id, now],
    );
    await client.query(
      `insert into listen_event (workspace_id, listen_session_id, type, created_at)
       values ($1, $2, 'page_view', $3), ($1, $2, 'play_start', $3),
         ($1, $2, 'complete', $3), ($1, $2, 'download', $3), ($1, $2, 'feedback', $3)`,
      [workspaceId, sessionId, now],
    );
    await client.query(
      `insert into feedback (workspace_id, listen_link_id, rating, will_play, comment)
       values ($1, $2, 4, 'yes', 'The second drop is perfect.')`,
      [workspaceId, link.id],
    );

    const failedEmail = `riley-${randomUUID()}@example.com`;
    const [failedContact] = (
      await client.query<{ id: string }>(
        `insert into contact (workspace_id, name, email, email_normalized)
         values ($1, 'Riley Example', $2, $2) returning id`,
        [workspaceId, failedEmail],
      )
    ).rows;
    if (!failedContact) throw new Error("failed contact fixture insert returned no row");
    const [failedRecipient] = (
      await client.query<{ id: string }>(
        `insert into campaign_recipient (workspace_id, campaign_id, contact_id, channel,
           display_name_snapshot)
         values ($1, $2, $3, 'email', 'Riley Example') returning id`,
        [workspaceId, campaignId, failedContact.id],
      )
    ).rows;
    if (!failedRecipient) throw new Error("failed recipient fixture insert returned no row");
    await client.query(
      `insert into message (workspace_id, campaign_recipient_id, state, error_code, failed_at)
       values ($1, $2, 'failed', 'delivery_unknown', $3)`,
      [workspaceId, failedRecipient.id, now],
    );
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

/**
 * One more recipient of the Night Drive campaign who only pressed the
 * SoundCloud link: an open, never a play.
 */
export async function seedSoundCloudPress(workspaceId: string): Promise<void> {
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  const client = await pool.connect();
  const one = async (sql: string, values: unknown[]) => {
    const id = (await client.query<{ id: string }>(sql, values)).rows[0]?.id;
    if (!id) throw new Error("insert returned no row");
    return id;
  };
  try {
    await client.query("begin");
    const campaignId = await one(
      `select id from campaign where workspace_id = $1 and name = 'Night Drive promo'`,
      [workspaceId],
    );
    const email = `theo-${randomUUID()}@example.com`;
    const contactId = await one(
      `insert into contact (workspace_id, name, email, email_normalized)
       values ($1, 'Theo Example', $2, $2) returning id`,
      [workspaceId, email],
    );
    const recipientId = await one(
      `insert into campaign_recipient (workspace_id, campaign_id, contact_id, channel,
         display_name_snapshot)
       values ($1, $2, $3, 'email', 'Theo Example') returning id`,
      [workspaceId, campaignId, contactId],
    );
    const sentAt = new Date(Date.now() - 2 * 60 * 60 * 1000);
    await one(
      `insert into message (workspace_id, campaign_recipient_id, to_address, subject, body,
         state, approved_at, queued_at, sent_at, attempts)
       values ($1, $2, $3, 'Night Drive', 'Hi {{soundcloud_link}}', 'sent', $4, $4, $4, 1)
       returning id`,
      [workspaceId, recipientId, email, sentAt],
    );
    const pressedAt = new Date();
    const linkId = await one(
      `insert into listen_link (workspace_id, campaign_recipient_id, first_viewed_at,
         soundcloud_opened_at, sessions)
       values ($1, $2, $3, $3, 1) returning id`,
      [workspaceId, recipientId, pressedAt],
    );
    const sessionId = randomUUID();
    await client.query(
      `insert into listen_session (id, workspace_id, listen_link_id, started_at, ua_class)
       values ($1, $2, $3, $4, 'mobile')`,
      [sessionId, workspaceId, linkId, pressedAt],
    );
    await client.query(
      `insert into listen_event (workspace_id, listen_session_id, type, created_at)
       values ($1, $2, 'soundcloud_open', $3)`,
      [workspaceId, sessionId, pressedAt],
    );
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}
