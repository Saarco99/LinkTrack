import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { listeningLook, workspace } from "@/server/db/schema";
import { isHexColor } from "@/server/domain/color";
import type { LookColors, LookLogo, SavedLook } from "@/server/domain/listening-look";

interface LogoFile {
  storageKey: string;
  contentType: string;
}

/** The look the artist saved, whether or not their plan shows it now. */
export async function getListeningLook(workspaceId: string): Promise<SavedLook | null> {
  const [row] = await db()
    .select({
      accent: listeningLook.accent,
      background: listeningLook.background,
      id: listeningLook.logoPublicId,
      width: listeningLook.logoWidth,
      height: listeningLook.logoHeight,
      tone: listeningLook.logoTone,
    })
    .from(listeningLook)
    .where(eq(listeningLook.workspaceId, workspaceId));
  // The database checks the colour too. It goes into a page's CSS, so it is
  // checked once more on the way out.
  if (!row || !isHexColor(row.accent)) return null;
  const { accent, background, id, width, height, tone } = row;
  const hasLogo = id !== null && width !== null && height !== null && tone !== null;
  return { accent, background, logo: hasLogo ? { id, width, height, tone } : null };
}

/** The logo behind a public URL, looked up by its random id alone, like the picture. */
export async function findLogo(publicId: string): Promise<LogoFile | null> {
  const [row] = await db()
    .select({
      storageKey: listeningLook.logoStorageKey,
      contentType: listeningLook.logoContentType,
    })
    .from(listeningLook)
    .where(eq(listeningLook.logoPublicId, publicId));
  if (!row || row.storageKey === null || row.contentType === null) return null;
  return { storageKey: row.storageKey, contentType: row.contentType };
}

export interface NewLogo extends LookLogo, LogoFile {
  sizeBytes: number;
}

/** "keep" leaves the logo as it is, null takes it away, and a new one replaces it. */
export type LogoChange = "keep" | null | NewLogo;

const logoColumns = (logo: NewLogo | null) => ({
  logoPublicId: logo?.id ?? null,
  logoStorageKey: logo?.storageKey ?? null,
  logoContentType: logo?.contentType ?? null,
  logoSizeBytes: logo?.sizeBytes ?? null,
  logoWidth: logo?.width ?? null,
  logoHeight: logo?.height ?? null,
  logoTone: logo?.tone ?? null,
});

/**
 * Saves the colours and the logo together. Returns the key of a file nothing
 * uses any more, for the caller to delete once this has committed; null when
 * the workspace is gone.
 */
export async function storeListeningLook(
  workspaceId: string,
  { accent, background }: LookColors,
  logo: LogoChange,
): Promise<{ unusedKey: string | null } | null> {
  return db().transaction(async (tx) => {
    // Locking the workspace makes two saves at once take turns.
    const [owner] = await tx
      .select({ id: workspace.id })
      .from(workspace)
      .where(eq(workspace.id, workspaceId))
      .for("update");
    if (!owner) return null;
    const [old] = await tx
      .select({ storageKey: listeningLook.logoStorageKey })
      .from(listeningLook)
      .where(eq(listeningLook.workspaceId, workspaceId));
    const values = { accent, background, ...(logo === "keep" ? {} : logoColumns(logo)) };
    await tx
      .insert(listeningLook)
      .values({ workspaceId, ...values })
      .onConflictDoUpdate({
        target: listeningLook.workspaceId,
        set: { ...values, updatedAt: new Date() },
      });
    return { unusedKey: logo === "keep" ? null : (old?.storageKey ?? null) };
  });
}

/** Forgets the look. Returns the logo's file key, or null when there was no look. */
export async function deleteListeningLook(
  workspaceId: string,
): Promise<{ unusedKey: string | null } | null> {
  const [row] = await db()
    .delete(listeningLook)
    .where(eq(listeningLook.workspaceId, workspaceId))
    .returning({ unusedKey: listeningLook.logoStorageKey });
  return row ?? null;
}
