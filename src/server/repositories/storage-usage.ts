import "server-only";
import { eq, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { artistPicture, listeningLook, trackAudio } from "@/server/db/schema";
import type { Executor } from "./messages";

/** The look's logo and background picture together. */
const lookFileBytes = sql<number>`coalesce(${listeningLook.logoSizeBytes}, 0) + coalesce(${listeningLook.backdropSizeBytes}, 0)`;

/** Bytes of every file the workspace has stored: track audio, profile pictures, logos and background pictures. */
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
  const [logos] = await executor
    .select({ total: sql<string>`coalesce(sum(${lookFileBytes}), 0)::bigint` })
    .from(listeningLook)
    .where(eq(listeningLook.workspaceId, workspaceId));
  return Number(audio?.total ?? 0) + Number(pictures?.total ?? 0) + Number(logos?.total ?? 0);
}

/** Workspaces that store more than this many bytes, across the site, for the admin area. */
export async function listWorkspacesAbove(
  bytes: number,
): Promise<{ workspaceId: string; usedBytes: number }[]> {
  const files = db()
    .select({ workspaceId: trackAudio.workspaceId, sizeBytes: trackAudio.sizeBytes })
    .from(trackAudio)
    .unionAll(
      db()
        .select({ workspaceId: artistPicture.workspaceId, sizeBytes: artistPicture.sizeBytes })
        .from(artistPicture),
    )
    .unionAll(
      db()
        .select({
          workspaceId: listeningLook.workspaceId,
          sizeBytes: lookFileBytes,
        })
        .from(listeningLook),
    )
    .as("files");
  const total = sql<string>`sum(${files.sizeBytes})`;
  const rows = await db()
    .select({ workspaceId: files.workspaceId, usedBytes: total })
    .from(files)
    .groupBy(files.workspaceId)
    .having(sql`${total} > ${bytes}`);
  return rows.map((row) => ({ ...row, usedBytes: Number(row.usedBytes) }));
}
