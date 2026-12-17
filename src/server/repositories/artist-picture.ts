import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { artistPicture, workspace } from "@/server/db/schema";

export interface StoredArtistPicture {
  storageKey: string;
  contentType: string;
  sizeBytes: number;
}

/** The public id of the workspace's picture, or null when there is none. */
export async function getArtistPictureId(workspaceId: string): Promise<string | null> {
  const [row] = await db()
    .select({ publicId: artistPicture.publicId })
    .from(artistPicture)
    .where(eq(artistPicture.workspaceId, workspaceId));
  return row?.publicId ?? null;
}

/**
 * The picture behind a public URL. Looked up by its random public id alone,
 * like a listening token: the id is the only key a visitor ever has.
 */
export async function findArtistPicture(publicId: string): Promise<StoredArtistPicture | null> {
  const [row] = await db()
    .select({
      storageKey: artistPicture.storageKey,
      contentType: artistPicture.contentType,
      sizeBytes: artistPicture.sizeBytes,
    })
    .from(artistPicture)
    .where(eq(artistPicture.publicId, publicId));
  return row ?? null;
}

/**
 * Records a new picture, replacing the old one. Returns the old file's key,
 * which the caller deletes once this has committed; null when the workspace
 * is gone.
 */
export async function replaceArtistPicture(
  workspaceId: string,
  file: StoredArtistPicture & { publicId: string },
): Promise<{ replacedKey: string | null } | null> {
  return db().transaction(async (tx) => {
    // Locking the workspace makes two uploads at once take turns.
    const [owner] = await tx
      .select({ id: workspace.id })
      .from(workspace)
      .where(eq(workspace.id, workspaceId))
      .for("update");
    if (!owner) return null;
    const [old] = await tx
      .delete(artistPicture)
      .where(eq(artistPicture.workspaceId, workspaceId))
      .returning({ storageKey: artistPicture.storageKey });
    await tx.insert(artistPicture).values({ workspaceId, ...file });
    return { replacedKey: old?.storageKey ?? null };
  });
}

/** Removes the row and returns the file's key for the caller to delete. */
export async function deleteArtistPicture(workspaceId: string): Promise<string | null> {
  const [row] = await db()
    .delete(artistPicture)
    .where(eq(artistPicture.workspaceId, workspaceId))
    .returning({ storageKey: artistPicture.storageKey });
  return row?.storageKey ?? null;
}
