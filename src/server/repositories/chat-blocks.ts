import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { poolChat, poolChatBlock } from "@/server/db/schema";

/**
 * The artists, by workspace, who blocked this listener or whom they blocked. A
 * block by the artist is also kept without its chat (ADR-0008, section 4).
 */
export async function blockedArtists(
  userId: string,
  workspaceIds: readonly string[],
  reader: Pick<ReturnType<typeof db>, "select"> = db(),
): Promise<Set<string>> {
  if (workspaceIds.length === 0) return new Set();
  const these = [...workspaceIds];
  const inChats = reader
    .select({ workspaceId: poolChat.workspaceId })
    .from(poolChat)
    .where(
      and(
        eq(poolChat.listenerUserId, userId),
        inArray(poolChat.workspaceId, these),
        sql`num_nonnulls(${poolChat.artistBlockedAt}, ${poolChat.listenerBlockedAt}) > 0`,
      ),
    );
  const kept = reader
    .select({ workspaceId: poolChatBlock.workspaceId })
    .from(poolChatBlock)
    .where(and(eq(poolChatBlock.userId, userId), inArray(poolChatBlock.workspaceId, these)));
  return new Set([...(await inChats), ...(await kept)].map(({ workspaceId }) => workspaceId));
}
