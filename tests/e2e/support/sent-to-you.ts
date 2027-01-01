import { Pool } from "pg";
import { E2E_DATABASE_URL, E2E_MAIL_DATABASE_URL } from "../config";

/** What the send job leaves behind when the email of this link reached `toAddress`. */
export async function emailWasSent(
  linkId: string,
  toAddress: string,
  { secondInstance = false, minutesAgo = 1 } = {},
): Promise<void> {
  const pool = new Pool({
    connectionString: secondInstance ? E2E_MAIL_DATABASE_URL : E2E_DATABASE_URL,
    max: 1,
  });
  try {
    const { rowCount } = await pool.query(
      `insert into message (workspace_id, campaign_recipient_id, to_address, state, sent_at)
       select workspace_id, campaign_recipient_id, $2, 'sent', now() - $3 * interval '1 minute'
       from listen_link where id = $1`,
      [linkId, toAddress, minutesAgo],
    );
    if (rowCount !== 1) throw new Error("there is no such link");
  } finally {
    await pool.end();
  }
}
