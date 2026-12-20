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

/** Saves a picture of the page when asked to: set SHOTS_DIR to a folder outside the repo. */
export async function shot(page: Page, name: string): Promise<void> {
  const folder = process.env.SHOTS_DIR;
  if (folder) await page.screenshot({ path: `${folder}/${name}.png`, fullPage: true });
}
