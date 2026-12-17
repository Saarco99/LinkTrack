import "server-only";
import { and, eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { memberPreference } from "@/server/db/schema";
import { resolveSentTiles, sentTilesToStore, type SentTileKey } from "@/server/domain/sent-tiles";

/** The member's Sent-page squares in order, or the defaults when none were chosen. */
export async function getSentTilesChoice(
  workspaceId: string,
  userId: string,
): Promise<SentTileKey[]> {
  const [row] = await db()
    .select({ sentTiles: memberPreference.sentTiles })
    .from(memberPreference)
    .where(and(eq(memberPreference.workspaceId, workspaceId), eq(memberPreference.userId, userId)));
  return resolveSentTiles(row?.sentTiles);
}

/** Saves the member's own choice; null goes back to the defaults. */
export async function saveSentTilesChoice(
  workspaceId: string,
  userId: string,
  keys: readonly SentTileKey[] | null,
): Promise<void> {
  const sentTiles = keys === null ? null : sentTilesToStore(keys);
  await db()
    .insert(memberPreference)
    .values({ workspaceId, userId, sentTiles })
    .onConflictDoUpdate({
      target: [memberPreference.workspaceId, memberPreference.userId],
      set: { sentTiles, updatedAt: new Date() },
    });
}
