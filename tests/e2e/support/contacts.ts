import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { generateListenToken } from "@/server/crypto/tokens";
import { E2E_DATABASE_URL } from "../config";

// Fictional data only: example.com addresses and made-up names (CLAUDE.md §9).

/** A picture on SoundCloud's image host; specs answer it with page.route, never the real host. */
export const E2E_AVATAR_URL = "https://i1.sndcdn.com/avatars-e2e0000-large.jpg";

export interface SeedContact {
  name: string;
  email?: string;
  soundcloudUrl?: string;
  avatarUrl?: string;
  genres?: string[];
  /** Gives the contact a delivered promo they listened to the end. */
  listenedToTheEnd?: boolean;
}

/** Contacts written straight to the e2e database, with any listening history. */
export async function seedContacts(
  workspaceId: string,
  contacts: readonly SeedContact[],
): Promise<string[]> {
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
    const ids: string[] = [];
    for (const seed of contacts) {
      const email = seed.email ?? null;
      const contactId = await one(
        `insert into contact
           (workspace_id, name, email, email_normalized, soundcloud_url,
            soundcloud_url_normalized, soundcloud_avatar_url, genres)
         values ($1, $2, $3, lower($3), $4, $4, $5, $6) returning id`,
        [
          workspaceId,
          seed.name,
          email,
          seed.soundcloudUrl ?? null,
          seed.avatarUrl ?? null,
          seed.genres ?? [],
        ],
      );
      ids.push(contactId);
      if (!seed.listenedToTheEnd) continue;
      const trackId = await one(
        "insert into track (workspace_id, title) values ($1, $2) returning id",
        [workspaceId, `Warm-up ${randomUUID().slice(0, 6)}`],
      );
      const campaignId = await one(
        `insert into campaign (workspace_id, track_id, name, link_expiry_days)
         values ($1, $2, 'Warm-up promo', 30) returning id`,
        [workspaceId, trackId],
      );
      const recipientId = await one(
        `insert into campaign_recipient (workspace_id, campaign_id, contact_id, channel)
         values ($1, $2, $3, 'email') returning id`,
        [workspaceId, campaignId, contactId],
      );
      const now = new Date();
      await client.query(
        `insert into listen_link
           (workspace_id, campaign_recipient_id, token_hash, token_issued_at, first_viewed_at,
            sessions, plays, max_depth_percent, listened_ms, completed_at)
         values ($1, $2, $3, $4, $4, 1, 1, 100, 300000, $4)`,
        [workspaceId, recipientId, generateListenToken().hash, now],
      );
    }
    await client.query("commit");
    return ids;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}
