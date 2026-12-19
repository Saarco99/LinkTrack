import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { E2E_DATABASE_URL } from "../config";

type Run = [startMs: number, endMs: number, passes: number];

/** Gives the seeded track an uploaded file's waveform: a quiet intro, then a loud drop at 1:00. */
export async function seedWaveform(workspaceId: string, trackId: string): Promise<void> {
  const peaks = Array.from({ length: 2000 }, (_, index) => {
    const wave = 0.08 * Math.sin(index / 9);
    return Number(((index < 1000 ? 0.55 : 0.85) + wave).toFixed(3));
  });
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    await pool.query(
      `insert into track_audio (workspace_id, track_id, storage_key, original_name, content_type,
         size_bytes, duration_ms, peaks)
       values ($1, $2, $3, 'night-drive.wav', 'audio/wav', 1000, 120000, $4)`,
      [workspaceId, trackId, randomUUID(), JSON.stringify(peaks)],
    );
  } finally {
    await pool.end();
  }
}

/**
 * Seeds a 2-minute track sent to fictional people in one campaign, each
 * with one listening visit that heard `runs`, as the beacon would have
 * stored them.
 */
export async function seedHeatMap(
  workspaceId: string,
  listeners: readonly Run[][],
): Promise<{ trackId: string; campaignId: string }> {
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
      `insert into track (workspace_id, title, version, duration_seconds)
       values ($1, 'Night Drive', 'Extended Mix', 120) returning id`,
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
    for (const [index, runs] of listeners.entries()) {
      const name = `Listener${index + 1} Example`;
      const email = `listener${index + 1}-${randomUUID()}@example.com`;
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
      const listenedMs = runs.reduce(
        (sum, [start, end, passes]) => sum + (end - start) * passes,
        0,
      );
      const linkId = await one(
        `insert into listen_link (workspace_id, campaign_recipient_id, first_viewed_at, plays,
           sessions, listened_ms)
         values ($1, $2, $3, 1, 1, $4) returning id`,
        [workspaceId, recipientId, sentAt, listenedMs],
      );
      const sessionId = await one(
        `insert into listen_session (id, workspace_id, listen_link_id, started_at, ua_class,
           listened_ms, heard, last_seen_at)
         values ($1, $2, $3, $4, 'desktop', $5, $6, $4) returning id`,
        [randomUUID(), workspaceId, linkId, sentAt, listenedMs, JSON.stringify(runs)],
      );
      await client.query(
        `insert into listen_event (workspace_id, listen_session_id, type, created_at)
         values ($1, $2, 'page_view', $3), ($1, $2, 'play_start', $3)`,
        [workspaceId, sessionId, sentAt],
      );
    }
    await client.query("commit");
    return { trackId, campaignId };
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}
