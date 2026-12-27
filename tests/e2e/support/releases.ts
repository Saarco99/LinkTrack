import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { giveTracksAudio, query } from "./campaign-message";

// Fictional data only (CLAUDE.md §9).

/** Tracks written straight to the e2e database, without a file or a link. */
export async function seedTracks(
  workspaceId: string,
  titles: readonly string[],
): Promise<string[]> {
  const ids: string[] = [];
  for (const title of titles) {
    const [row] = await query<{ id: string }>(
      `insert into track (workspace_id, title) values ($1, $2) returning id`,
      [workspaceId, title],
    );
    if (!row) throw new Error("insert returned no row");
    ids.push(row.id);
  }
  await giveTracksAudio(workspaceId);
  return ids;
}

/** A release of new tracks, in the given order. */
export async function seedRelease(
  workspaceId: string,
  title: string,
  trackTitles: readonly string[],
): Promise<{ releaseId: string; trackIds: string[] }> {
  const trackIds = await seedTracks(workspaceId, trackTitles);
  return { releaseId: await releaseOf(workspaceId, title, trackIds), trackIds };
}

/** A release of tracks that are already there. */
export async function releaseOf(
  workspaceId: string,
  title: string,
  trackIds: readonly string[],
): Promise<string> {
  const [row] = await query<{ id: string }>(
    `insert into release (workspace_id, title) values ($1, $2) returning id`,
    [workspaceId, title],
  );
  if (!row) throw new Error("insert returned no row");
  for (const [index, trackId] of trackIds.entries()) {
    await query(
      `insert into release_track (workspace_id, release_id, track_id, position)
       values ($1, $2, $3, $4)`,
      [workspaceId, row.id, trackId, index + 1],
    );
  }
  return row.id;
}

/** An artist name and an email account to send from; nothing is ever sent with it. */
export async function seedSender(workspaceId: string): Promise<void> {
  await query(
    `insert into artist_profile (workspace_id, display_name) values ($1, 'Nova Lights')`,
    [workspaceId],
  );
  await query(
    `insert into channel_account (workspace_id, label, from_name, from_email, smtp_host, smtp_port,
       smtp_security, smtp_username, credentials_encrypted)
     values ($1, 'Studio', 'Nova Lights', 'nova@example.com', 'smtp.example.com', 587, 'starttls',
       'nova@example.com', 'not-used-by-this-spec')`,
    [workspaceId],
  );
}

/** Saves a picture of the page when asked to: set SHOTS_DIR to a folder outside the repo. */
export async function shot(page: Page, name: string): Promise<void> {
  const folder = process.env.SHOTS_DIR;
  if (folder) await page.screenshot({ path: `${folder}/${name}.png`, fullPage: true });
}

/**
 * A finished release campaign: Mara heard the first track whole and some of
 * the second, Jonas and Ines heard part of the first.
 */
export async function seedReleaseResults(
  workspaceId: string,
): Promise<{ campaignId: string; maraId: string }> {
  const { releaseId, trackIds } = await seedRelease(workspaceId, "Harbour Lights EP", [
    "Night Drive",
    "Slow Tide",
    "Glass Harbour",
  ]);
  await query(`update track set duration_seconds = 240 where workspace_id = $1`, [workspaceId]);
  const [first = "", second = ""] = trackIds;
  const one = async (text: string, values: unknown[]) => {
    const [row] = await query<{ id: string }>(`${text} returning id`, values);
    if (!row) throw new Error("insert returned no row");
    return row.id;
  };
  const campaignId = await one(
    `insert into campaign (workspace_id, release_id, name, link_expiry_days, subject_template,
       body_template, status)
     values ($1, $2, 'EP promo', 30, 'New EP', 'Hi {{listen_link}}', 'completed')`,
    [workspaceId, releaseId],
  );
  const at = new Date(Date.now() - 60 * 60 * 1000);
  const people = [
    {
      name: "Mara Example",
      heard: [
        { track: first, percent: 100, willPlay: "yes" },
        { track: second, percent: 50, willPlay: "maybe" },
      ],
    },
    { name: "Jonas Example", heard: [{ track: first, percent: 50, willPlay: null }] },
    { name: "Ines Example", heard: [{ track: first, percent: 25, willPlay: "no" }] },
  ];
  let maraId = "";
  for (const { name, heard } of people) {
    const email = `${name.split(" ")[0]?.toLowerCase()}-${randomUUID()}@example.com`;
    const contactId = await one(
      `insert into contact (workspace_id, name, email, email_normalized) values ($1, $2, $3, $3)`,
      [workspaceId, name, email],
    );
    if (name === "Mara Example") maraId = contactId;
    const recipientId = await one(
      `insert into campaign_recipient (workspace_id, campaign_id, contact_id, channel)
       values ($1, $2, $3, 'email')`,
      [workspaceId, campaignId, contactId],
    );
    await one(
      `insert into message (workspace_id, campaign_recipient_id, to_address, subject, body, state,
         sent_at)
       values ($1, $2, $3, 'New EP', 'Hi {{listen_link}}', 'sent', $4)`,
      [workspaceId, recipientId, email, at],
    );
    const depth = Math.floor(heard.reduce((sum, row) => sum + row.percent, 0) / trackIds.length);
    const linkId = await one(
      `insert into listen_link (workspace_id, campaign_recipient_id, token_issued_at,
         first_viewed_at, plays, max_depth_percent)
       values ($1, $2, $3, $3, 1, $4)`,
      [workspaceId, recipientId, at, depth],
    );
    const sessionId = await one(
      `insert into listen_session (id, workspace_id, listen_link_id, ua_class)
       values ($1, $2, $3, 'desktop')`,
      [randomUUID(), workspaceId, linkId],
    );
    await query(
      `insert into listen_event (workspace_id, listen_session_id, type, created_at)
       values ($1, $2, 'page_view', $3)`,
      [workspaceId, sessionId, at],
    );
    for (const { track, percent, willPlay } of heard) {
      const listenedMs = percent * 2400;
      await query(
        `insert into listen_link_track (workspace_id, listen_link_id, track_id, plays,
           max_depth_percent, listened_ms, completed_at, will_play)
         values ($1, $2, $3, 1, $4, $5, $6, $7)`,
        [workspaceId, linkId, track, percent, listenedMs, percent === 100 ? at : null, willPlay],
      );
      await query(
        `insert into listen_session_track (workspace_id, listen_session_id, track_id,
           listened_ms, heard)
         values ($1, $2, $3, $4, $5)`,
        [workspaceId, sessionId, track, listenedMs, JSON.stringify([[0, listenedMs, 1]])],
      );
      await query(
        `insert into listen_event (workspace_id, listen_session_id, type, track_id, created_at)
         values ($1, $2, 'play_start', $3, $4)`,
        [workspaceId, sessionId, track, at],
      );
    }
    if (name === "Mara Example") {
      await query(
        `insert into feedback (workspace_id, listen_link_id, rating, will_play, comment,
           favorite_track_id)
         values ($1, $2, 5, 'yes', 'The first one is a closer.', $3)`,
        [workspaceId, linkId, first],
      );
    }
  }
  return { campaignId, maraId };
}
