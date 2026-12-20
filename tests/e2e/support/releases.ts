import type { Page } from "@playwright/test";
import { query } from "./campaign-message";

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
