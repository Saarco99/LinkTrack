import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { listeningLook, workspace } from "@/server/db/schema";
import { isHexColor } from "@/server/domain/color";
import type { LookColors, LookLogo, SavedLook } from "@/server/domain/listening-look";
import type { BackdropPicture, HeadingFont, SavedBackdrop } from "@/server/domain/listening-style";
import type { SavedExtras } from "@/server/domain/page-extras";
import { storeListeningExtras } from "./listening-extras";

interface StoredFile {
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
      font: listeningLook.headingFont,
      backdrop: listeningLook.backdrop,
      backdropId: listeningLook.backdropPublicId,
      backdropWidth: listeningLook.backdropWidth,
      backdropHeight: listeningLook.backdropHeight,
    })
    .from(listeningLook)
    .where(eq(listeningLook.workspaceId, workspaceId));
  // The database checks the colour too. It goes into a page's CSS, so it is
  // checked once more on the way out.
  if (!row || !isHexColor(row.accent)) return null;
  const { accent, background, id, width, height, tone } = row;
  const hasLogo = id !== null && width !== null && height !== null && tone !== null;
  return {
    accent,
    background,
    logo: hasLogo ? { id, width, height, tone } : null,
    style: { font: row.font, backdrop: backdropOf(row) },
  };
}

function backdropOf(row: {
  backdrop: SavedBackdrop["kind"];
  backdropId: string | null;
  backdropWidth: number | null;
  backdropHeight: number | null;
}): SavedBackdrop {
  if (row.backdrop !== "picture") return { kind: row.backdrop };
  const { backdropId: id, backdropWidth: width, backdropHeight: height } = row;
  // The database keeps the picture complete; without one the page is plain.
  if (id === null || width === null || height === null) return { kind: "plain" };
  return { kind: "picture", picture: { id, width, height } };
}

/** The logo behind a public URL, looked up by its random id alone, like the picture. */
export async function findLogo(publicId: string): Promise<StoredFile | null> {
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

/** The background picture behind a public URL, the same way. */
export async function findBackdrop(publicId: string): Promise<StoredFile | null> {
  const [row] = await db()
    .select({
      storageKey: listeningLook.backdropStorageKey,
      contentType: listeningLook.backdropContentType,
    })
    .from(listeningLook)
    .where(eq(listeningLook.backdropPublicId, publicId));
  if (!row || row.storageKey === null || row.contentType === null) return null;
  return { storageKey: row.storageKey, contentType: row.contentType };
}

export interface NewLogo extends LookLogo, StoredFile {
  sizeBytes: number;
}

export interface NewBackdrop extends BackdropPicture, StoredFile {
  sizeBytes: number;
}

/** "keep" leaves the logo as it is, null takes it away, and a new one replaces it. */
export type LogoChange = "keep" | null | NewLogo;

/** A picture is "keep" (the one saved) or a new one; any other background drops it. */
export type BackdropChange =
  { kind: "plain" | "artwork" } | { kind: "picture"; picture: "keep" | NewBackdrop };

export interface LookChanges {
  colors: LookColors;
  logo: LogoChange;
  /** Left out: the font and the background stay as they are. */
  style?: { font: HeadingFont; backdrop: BackdropChange };
  /** Left out: the questions and links stay as they are. */
  extras?: SavedExtras;
}

const logoColumns = (logo: NewLogo | null) => ({
  logoPublicId: logo?.id ?? null,
  logoStorageKey: logo?.storageKey ?? null,
  logoContentType: logo?.contentType ?? null,
  logoSizeBytes: logo?.sizeBytes ?? null,
  logoWidth: logo?.width ?? null,
  logoHeight: logo?.height ?? null,
  logoTone: logo?.tone ?? null,
});

const backdropColumns = (picture: NewBackdrop | null) => ({
  backdropPublicId: picture?.id ?? null,
  backdropStorageKey: picture?.storageKey ?? null,
  backdropContentType: picture?.contentType ?? null,
  backdropSizeBytes: picture?.sizeBytes ?? null,
  backdropWidth: picture?.width ?? null,
  backdropHeight: picture?.height ?? null,
});

export type StoreLookResult =
  /** Keys of files nothing uses any more, for the caller to delete once this has committed. */
  { ok: true; unusedKeys: string[] } | { ok: false; error: "not_found" | "no_backdrop" };

/**
 * Saves the colours, the logo, the style and the extras together. A picture
 * that is to be kept must be there; nothing is saved when it is not.
 */
export async function storeListeningLook(
  workspaceId: string,
  { colors: { accent, background }, logo, style, extras }: LookChanges,
): Promise<StoreLookResult> {
  return db().transaction(async (tx) => {
    // Locking the workspace makes two saves at once take turns.
    const [owner] = await tx
      .select({ id: workspace.id })
      .from(workspace)
      .where(eq(workspace.id, workspaceId))
      .for("update");
    if (!owner) return { ok: false, error: "not_found" };
    const [old] = await tx
      .select({
        logoKey: listeningLook.logoStorageKey,
        backdropKey: listeningLook.backdropStorageKey,
      })
      .from(listeningLook)
      .where(eq(listeningLook.workspaceId, workspaceId));
    const unusedKeys: string[] = [];
    if (logo !== "keep" && old?.logoKey) unusedKeys.push(old.logoKey);

    let styleValues = {};
    if (style) {
      const { backdrop } = style;
      const keepsPicture = backdrop.kind === "picture" && backdrop.picture === "keep";
      if (keepsPicture && !old?.backdropKey) return { ok: false, error: "no_backdrop" };
      if (!keepsPicture && old?.backdropKey) unusedKeys.push(old.backdropKey);
      const newPicture =
        backdrop.kind === "picture" && backdrop.picture !== "keep" ? backdrop.picture : null;
      styleValues = {
        headingFont: style.font,
        backdrop: backdrop.kind,
        ...(keepsPicture ? {} : backdropColumns(newPicture)),
      };
    }

    const values = {
      accent,
      background,
      ...(logo === "keep" ? {} : logoColumns(logo)),
      ...styleValues,
    };
    // An update when the row is there: Postgres checks an insert's own row
    // before ON CONFLICT, and a kept picture is not in it.
    if (old) {
      await tx
        .update(listeningLook)
        .set({ ...values, updatedAt: new Date() })
        .where(eq(listeningLook.workspaceId, workspaceId));
    } else {
      await tx.insert(listeningLook).values({ workspaceId, ...values });
    }
    if (extras) await storeListeningExtras(tx, workspaceId, extras);
    return { ok: true, unusedKeys };
  });
}

/** Forgets the look. Returns the keys of its files, or null when there was no look. */
export async function deleteListeningLook(
  workspaceId: string,
): Promise<{ unusedKeys: string[] } | null> {
  const [row] = await db()
    .delete(listeningLook)
    .where(eq(listeningLook.workspaceId, workspaceId))
    .returning({ logo: listeningLook.logoStorageKey, backdrop: listeningLook.backdropStorageKey });
  if (!row) return null;
  return { unusedKeys: [row.logo, row.backdrop].filter((key) => key !== null) };
}
