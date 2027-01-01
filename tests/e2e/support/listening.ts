import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { encrypt } from "@/server/crypto/encryption";
import { createKeyring } from "@/server/crypto/keyring";
import { generateListenToken } from "@/server/crypto/tokens";
import { E2E_DATABASE_URL, E2E_ENCRYPTION_KEY, E2E_MAIL_DATABASE_URL } from "../config";

// Fictional data only: example.com addresses and made-up names (CLAUDE.md §9).

const DAY_MS = 24 * 60 * 60 * 1000;

type LinkState = "open" | "revoked" | "expired";

export interface SeededLink {
  token: string;
  linkId: string;
}

/** What the artist set for this recipient, and what the recipient already used. */
export interface LinkAccess {
  allowDownload?: boolean;
  feedbackBeforeDownload?: boolean;
  playLimit?: number | null;
  plays?: number;
  /** The person's role; "other" when left out, as for a new contact. */
  role?: "dj" | "producer" | "label" | "press" | "other";
  /** Adds the person to the campaign of this link instead of a new one. */
  sameCampaignAs?: string;
}

/** Which of the suite's two servers the link is for. */
export interface LinkPlace {
  secondInstance?: boolean;
  state?: LinkState;
}

/**
 * A recipient with a listening link, written the way the send job leaves it:
 * only the token's hash is stored. The stream is a Dropbox file the page loads
 * with preload="none", so the spec never contacts Dropbox.
 */
export async function seedListenLink(
  state: LinkState = "open",
  access: LinkAccess = {},
): Promise<SeededLink> {
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  const client = await pool.connect();
  const { token, hash } = generateListenToken();
  try {
    await client.query("begin");
    const one = async (sql: string, values: unknown[]) => {
      const result = await client.query<{ id: string }>(sql, values);
      const id = result.rows[0]?.id;
      if (!id) throw new Error("insert returned no row");
      return id;
    };
    const workspaceId = await one(
      "insert into workspace (name) values ('Listening e2e') returning id",
      [],
    );
    await client.query(
      "insert into artist_profile (workspace_id, display_name) values ($1, 'Nova Lights')",
      [workspaceId],
    );
    const trackId = await one(
      `insert into track (workspace_id, title, version, bpm, duration_seconds, highlight_seconds)
       values ($1, 'Night Drive', 'Extended Mix', 124, 390, 135) returning id`,
      [workspaceId],
    );
    await client.query(
      `insert into track_asset (workspace_id, track_id, kind, purpose, url_encrypted, url_display, is_primary)
       values ($1, $2, 'dropbox', 'stream', $3, 'dropbox.com/…/night-drive.mp3', true)`,
      [
        workspaceId,
        trackId,
        encrypt(
          "asset-url",
          "https://www.dropbox.com/scl/fi/e2e/night-drive.mp3?rlkey=e2e-secret-rlkey&raw=1",
          createKeyring(E2E_ENCRYPTION_KEY),
        ),
      ],
    );
    const linkId = await insertLink(client, workspaceId, { trackId }, hash, state, access);
    await client.query("commit");
    return { token, linkId };
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

/** A contact, campaign and listening link for a track or a release that already exists. */
async function insertLink(
  client: PoolClient,
  workspaceId: string,
  subject: { trackId: string } | { releaseId: string },
  hash: string,
  state: LinkState,
  access: LinkAccess = {},
): Promise<string> {
  const one = async (sql: string, values: unknown[]) => {
    const result = await client.query<{ id: string }>(sql, values);
    const id = result.rows[0]?.id;
    if (!id) throw new Error("insert returned no row");
    return id;
  };
  const email = `avery-${randomUUID()}@example.com`;
  const contactId = await one(
    `insert into contact (workspace_id, name, email, email_normalized, role)
       values ($1, 'Avery Quinn', $2, $2, $3) returning id`,
    [workspaceId, email, access.role ?? "other"],
  );
  const campaignId = access.sameCampaignAs
    ? await one(
        `select r.campaign_id as id from listen_link l
           join campaign_recipient r on r.id = l.campaign_recipient_id
         where l.id = $1 and l.workspace_id = $2`,
        [access.sameCampaignAs, workspaceId],
      )
    : await one(
        `insert into campaign
           (workspace_id, track_id, release_id, name, link_expiry_days, feedback_before_download)
         values ($1, $2, $3, 'Night Drive promo', 30, $4) returning id`,
        [
          workspaceId,
          "trackId" in subject ? subject.trackId : null,
          "releaseId" in subject ? subject.releaseId : null,
          access.feedbackBeforeDownload ?? false,
        ],
      );
  const recipientId = await one(
    `insert into campaign_recipient (workspace_id, campaign_id, contact_id, channel)
       values ($1, $2, $3, 'email') returning id`,
    [workspaceId, campaignId, contactId],
  );
  const now = Date.now();
  const linkId = await one(
    `with link as (
         insert into listen_link
           (workspace_id, campaign_recipient_id, token_issued_at, expires_at, revoked_at,
            allow_download, play_limit, plays)
         values ($1, $2, $4, $5, $6, $7, $8, $9) returning id
       ), token as (
         insert into listen_link_token (workspace_id, listen_link_id, token_hash, issued_at)
         select $1, id, $3, $4 from link
       )
       select id from link`,
    [
      workspaceId,
      recipientId,
      hash,
      new Date(now),
      new Date(state === "expired" ? now - 1000 : now + 30 * DAY_MS),
      state === "revoked" ? new Date(now) : null,
      access.allowDownload ?? false,
      access.playLimit ?? null,
      access.plays ?? 0,
    ],
  );
  return linkId;
}

async function seedLink(
  workspaceId: string,
  subject: { trackId: string } | { releaseId: string },
  access: LinkAccess,
  { secondInstance = false, state = "open" }: LinkPlace = {},
): Promise<SeededLink> {
  const pool = new Pool({
    connectionString: secondInstance ? E2E_MAIL_DATABASE_URL : E2E_DATABASE_URL,
    max: 1,
  });
  const client = await pool.connect();
  const { token, hash } = generateListenToken();
  try {
    const linkId = await insertLink(client, workspaceId, subject, hash, state, access);
    return { token, linkId };
  } finally {
    client.release();
    await pool.end();
  }
}

/** A listening link for one of a test member's own tracks. */
export function seedListenLinkForTrack(
  workspaceId: string,
  trackId: string,
  access: LinkAccess = {},
  place: LinkPlace = {},
): Promise<SeededLink> {
  return seedLink(workspaceId, { trackId }, access, place);
}

/** One listening link for a whole release. */
export function seedListenLinkForRelease(
  workspaceId: string,
  releaseId: string,
  access: LinkAccess = {},
  place: LinkPlace = {},
): Promise<SeededLink> {
  return seedLink(workspaceId, { releaseId }, access, place);
}

/** The link's aggregates and feedback, as the dashboard will read them. */
export async function readListenLink(linkId: string) {
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    const link = await pool.query<{
      sessions: number;
      plays: number;
      downloads: number;
      first_viewed_at: Date | null;
    }>("select sessions, plays, downloads, first_viewed_at from listen_link where id = $1", [
      linkId,
    ]);
    const feedback = await pool.query<{ rating: number | null; will_play: string | null }>(
      "select rating, will_play from feedback where listen_link_id = $1",
      [linkId],
    );
    return { link: link.rows[0], feedback: feedback.rows[0] };
  } finally {
    await pool.end();
  }
}
