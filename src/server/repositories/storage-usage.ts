import "server-only";
import { eq, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { artistPicture, trackAudio } from "@/server/db/schema";
import type { Executor } from "./messages";

/** Bytes of every file the workspace has stored: track audio and profile pictures. */
export async function workspaceUploadBytes(
  workspaceId: string,
  executor: Executor = db(),
): Promise<number> {
  const [audio] = await executor
    .select({ total: sql<string>`coalesce(sum(${trackAudio.sizeBytes}), 0)::bigint` })
    .from(trackAudio)
    .where(eq(trackAudio.workspaceId, workspaceId));
  const [pictures] = await executor
    .select({ total: sql<string>`coalesce(sum(${artistPicture.sizeBytes}), 0)::bigint` })
    .from(artistPicture)
    .where(eq(artistPicture.workspaceId, workspaceId));
  return Number(audio?.total ?? 0) + Number(pictures?.total ?? 0);
}
