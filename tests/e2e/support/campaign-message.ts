import { expect, type Page } from "@playwright/test";
import { Pool } from "pg";
import { E2E_DATABASE_URL } from "../config";

// Fictional people and example.com addresses only (CLAUDE.md §9).

export interface Person {
  name: string;
  channel?: "email" | "soundcloud" | "whatsapp";
}

export async function query<Row>(text: string, values: unknown[]): Promise<Row[]> {
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    return (await pool.query(text, values)).rows as Row[];
  } finally {
    await pool.end();
  }
}

async function insert(text: string, values: unknown[]): Promise<string> {
  const [row] = await query<{ id: string }>(`${text} returning id`, values);
  if (!row) throw new Error("insert returned no row");
  return row.id;
}

/** Two of the templates that an account which signs up begins with; a seeded workspace has none. */
export async function giveStarterTemplates(workspaceId: string): Promise<void> {
  await query(
    `insert into message_template (workspace_id, name, subject, body) values
       ($1, 'A DJ I don''t know', '{{first_name}}, {{track}} for your sets',
        E'Hi {{first_name}},\\n\\nI''m {{artist}}, and this is {{track}}:\\n{{listen_link}}'),
       ($1, 'A label', '{{first_name}}, a demo from {{artist}}',
        E'Hi {{first_name}},\\n\\nWould you sign it?\\n{{listen_link}}')`,
    [workspaceId],
  );
}

/** Puts a template's text into the message, as far as the page asks nothing first. */
export async function takeTemplate(page: Page, name: string): Promise<void> {
  const use = page.getByRole("button", { name: "Use template" });
  // A choice from before the page's scripts run does nothing.
  await expect(async () => {
    await page.getByRole("combobox", { name: "Pick a template" }).selectOption("");
    await page.getByRole("combobox", { name: "Pick a template" }).selectOption(name);
    await expect(use).toBeEnabled({ timeout: 1_000 });
  }).toPass();
  await use.click();
}

export interface SeedOptions {
  /** Gives the track a private SoundCloud link. */
  soundcloudLink?: boolean;
}

/**
 * Gives every track of the workspace an uploaded file, as far as the app can
 * tell without playing it: a campaign is only approved when its tracks play.
 */
export async function giveTracksAudio(workspaceId: string): Promise<void> {
  await query(
    `insert into track_audio
       (workspace_id, track_id, storage_key, original_name, content_type, size_bytes)
     select t.workspace_id, t.id, t.workspace_id || '/' || t.id || '.wav', 'track.wav', 'audio/wav', 1024
     from track t
     where t.workspace_id = $1
       and not exists (select 1 from track_audio a where a.track_id = t.id)`,
    [workspaceId],
  );
}

/** A draft campaign with no message yet, and a draft for each person. */
export async function seedCampaign(
  workspaceId: string,
  people: readonly Person[],
  { soundcloudLink = false }: SeedOptions = {},
): Promise<string> {
  await query(
    `insert into artist_profile (workspace_id, display_name) values ($1, 'Nova Lights')`,
    [workspaceId],
  );
  // No BPM, so a message that uses it cannot be written.
  const trackId = await insert(
    `insert into track (workspace_id, title, version) values ($1, 'Night Drive', 'Extended Mix')`,
    [workspaceId],
  );
  await giveTracksAudio(workspaceId);
  if (soundcloudLink) {
    // The message screen only asks whether there is a link; it never reads it.
    await insert(
      `insert into track_asset (workspace_id, track_id, kind, purpose, url_encrypted, url_display)
       values ($1, $2, 'soundcloud_secret', 'stream', 'not-read-by-this-spec',
         'soundcloud.com/example')`,
      [workspaceId, trackId],
    );
  }
  const accountId = await insert(
    `insert into channel_account (workspace_id, label, from_name, from_email, smtp_host, smtp_port,
       smtp_security, smtp_username, credentials_encrypted)
     values ($1, 'Studio', 'Nova Lights', 'nova@example.com', 'smtp.example.com', 587, 'starttls',
       'nova@example.com', 'not-used-by-this-spec')`,
    [workspaceId],
  );
  const campaignId = await insert(
    `insert into campaign (workspace_id, name, track_id, channel_account_id, body_template,
       link_expiry_days)
     values ($1, 'Night Drive promo', $2, $3, '', 30)`,
    [workspaceId, trackId, accountId],
  );
  for (const { name, channel = "email" } of people) {
    const email = `${name.split(" ")[0]?.toLowerCase()}@example.com`;
    const contactId = await insert(
      `insert into contact (workspace_id, name, email, email_normalized) values ($1, $2, $3, $3)`,
      [workspaceId, name, email],
    );
    const recipientId = await insert(
      `insert into campaign_recipient (workspace_id, campaign_id, contact_id, channel,
         display_name_snapshot) values ($1, $2, $3, $4, $5)`,
      [workspaceId, campaignId, contactId, channel, name],
    );
    await insert(
      `insert into message (workspace_id, campaign_recipient_id, channel_account_id, to_address)
       values ($1, $2, $3, $4)`,
      channel === "email"
        ? [workspaceId, recipientId, accountId, email]
        : [workspaceId, recipientId, null, "https://soundcloud.com/example"],
    );
  }
  return campaignId;
}
