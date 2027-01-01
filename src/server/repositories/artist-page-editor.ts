import "server-only";
import { and, asc, desc, eq, inArray, isNull, notInArray, or, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  artistPage,
  artistPageAddress,
  artistPagePart,
  track,
  trackReleaseLink,
  workspace,
} from "@/server/db/schema";
import type { EditorTrack, PageInput, PartInput } from "@/server/domain/artist-page/editor";
import type { PageLook } from "@/server/domain/artist-page/looks";
import { trackIsOut } from "@/server/domain/artist-page/parts";
import type { HexColor } from "@/server/domain/color";
import { releaseButtonName } from "@/server/domain/release-day";
import { reportTrackName } from "@/server/domain/release-report";

export interface EditablePage {
  isOn: boolean;
  /** Why an admin took it down; null for every other page. */
  takenDownReason: string | null;
  /** Its address of now. */
  address: string;
  look: PageLook;
  accent: HexColor;
  /** Another one after every save (`storePage`). */
  version: string;
  timeZone: string;
}

const versionOf = (updatedAt: Date): string => updatedAt.toISOString();

/** The artist's own page, on or off; null before they made one. */
export async function getEditablePage(workspaceId: string): Promise<EditablePage | null> {
  const [row] = await db()
    .select({
      isOn: artistPage.isOn,
      takenDownReason: artistPage.takenDownReason,
      address: artistPageAddress.address,
      look: artistPage.look,
      accent: artistPage.accent,
      updatedAt: artistPage.updatedAt,
      timeZone: workspace.timezone,
    })
    .from(artistPage)
    .innerJoin(workspace, eq(workspace.id, artistPage.workspaceId))
    .innerJoin(
      artistPageAddress,
      and(
        eq(artistPageAddress.workspaceId, artistPage.workspaceId),
        isNull(artistPageAddress.replacedAt),
      ),
    )
    .where(eq(artistPage.workspaceId, workspaceId));
  if (!row) return null;
  const { updatedAt, ...page } = row;
  return { ...page, version: versionOf(updatedAt) };
}

/** The artist's tracks that are out, the newest first, and those on the page already. */
export async function listEditorTracks(
  workspaceId: string,
  { onPage, timeZone, now }: { onPage: readonly string[]; timeZone: string; now: Date },
): Promise<EditorTrack[]> {
  const rows = await db()
    .select()
    .from(track)
    .where(
      and(
        eq(track.workspaceId, workspaceId),
        or(eq(track.status, "released"), inArray(track.id, [...onPage])),
      ),
    )
    .orderBy(sql`${track.releaseDate} desc nulls last`, desc(track.createdAt), asc(track.id));
  const tracks = rows
    .map((row) => ({ row, isOut: trackIsOut(row, timeZone, now) }))
    .filter(({ row, isOut }) => isOut || onPage.includes(row.id));
  const links = await db()
    .select({
      trackId: trackReleaseLink.trackId,
      url: trackReleaseLink.url,
      label: trackReleaseLink.label,
    })
    .from(trackReleaseLink)
    .where(
      and(
        eq(trackReleaseLink.workspaceId, workspaceId),
        inArray(
          trackReleaseLink.trackId,
          tracks.map(({ row }) => row.id),
        ),
      ),
    )
    .orderBy(asc(trackReleaseLink.position));
  return tracks.map(({ row, isOut }) => ({
    trackId: row.id,
    title: reportTrackName(row),
    isOut,
    artworkUrl: row.artworkUrl,
    stores: links
      .filter((link) => link.trackId === row.id)
      .map((link) => ({ name: releaseButtonName(link), url: link.url })),
  }));
}

export interface PartPictureFile {
  pictureId: string;
  pictureStorageKey: string;
  pictureContentType: string;
  pictureSizeBytes: number;
}
const NO_PICTURE = {
  pictureId: null,
  pictureStorageKey: null,
  pictureContentType: null,
  pictureSizeBytes: null,
};

/** The columns of a part. Each kind leaves the ones it does not have empty. */
function columnsOf(part: PartInput, file: PartPictureFile | undefined) {
  const picture = part.kind === "link" && part.picture === "keep" ? {} : (file ?? NO_PICTURE);
  return {
    kind: part.kind,
    isOn: part.isOn,
    showFrom: part.showFrom,
    hideAfter: part.hideAfter,
    standsOut: part.kind === "link" && part.standsOut,
    title: "title" in part ? part.title : null,
    note: "note" in part ? part.note : null,
    url: part.kind === "link" ? part.url : null,
    email: part.kind === "booking" ? part.email : null,
    shows: part.kind === "shows" ? part.shows : [],
    trackId: part.kind === "release" ? part.trackId : null,
    ...picture,
  };
}

export type StoreResult =
  | { ok: true; version: string; removedKeys: string[] }
  /** `changed`: another window or phone saved in between. `trackGone`: a track was deleted. */
  | { ok: false; error: "changed" | "trackGone" };

/** The whole page in one step: look, colour, and every part in its order. Parts that are not named go. */
export async function storePage(
  workspaceId: string,
  input: PageInput,
  files: ReadonlyMap<string, PartPictureFile>,
): Promise<StoreResult> {
  const ofWorkspace = eq(artistPagePart.workspaceId, workspaceId);
  return db().transaction(async (tx): Promise<StoreResult> => {
    // Two saves of one page take turns.
    const [page] = await tx
      .select({ updatedAt: artistPage.updatedAt })
      .from(artistPage)
      .where(eq(artistPage.workspaceId, workspaceId))
      .for("update");
    if (!page || versionOf(page.updatedAt) !== input.version)
      return { ok: false, error: "changed" };

    const trackIds = [
      ...new Set(input.parts.flatMap((part) => (part.kind === "release" ? [part.trackId] : []))),
    ];
    const known = await tx
      .select({ id: track.id })
      .from(track)
      .where(and(eq(track.workspaceId, workspaceId), inArray(track.id, trackIds)))
      .for("key share");
    if (known.length < trackIds.length) return { ok: false, error: "trackGone" };

    const before = await tx
      .select({ id: artistPagePart.id, key: artistPagePart.pictureStorageKey })
      .from(artistPagePart)
      .where(ofWorkspace);
    const ids = input.parts.map((part) => part.id);
    await tx.delete(artistPagePart).where(and(ofWorkspace, notInArray(artistPagePart.id, ids)));
    // Only one link stands out at any moment, also while this goes through them one by one.
    await tx.update(artistPagePart).set({ standsOut: false }).where(ofWorkspace);
    for (const [position, part] of input.parts.entries()) {
      const values = { ...columnsOf(part, files.get(part.id)), position };
      if (before.some((one) => one.id === part.id)) {
        await tx
          .update(artistPagePart)
          .set(values)
          .where(and(ofWorkspace, eq(artistPagePart.id, part.id)));
      } else {
        await tx.insert(artistPagePart).values({ ...values, id: part.id, workspaceId });
      }
    }
    const kept = await tx
      .select({ key: artistPagePart.pictureStorageKey })
      .from(artistPagePart)
      .where(ofWorkspace);
    const [saved] = await tx
      .update(artistPage)
      .set({ look: input.look, accent: input.accent, updatedAt: new Date() })
      .where(eq(artistPage.workspaceId, workspaceId))
      .returning({ updatedAt: artistPage.updatedAt });
    return {
      ok: true,
      version: versionOf(saved?.updatedAt ?? page.updatedAt),
      removedKeys: before.flatMap(({ key }) =>
        key !== null && !kept.some((one) => one.key === key) ? [key] : [],
      ),
    };
  });
}

/**
 * On or off; false for a page that an admin took down, which stays as it is
 * until they bring it back. The version stays: what somebody has open in the
 * editor is still the newest.
 */
export async function setPageOn(workspaceId: string, isOn: boolean): Promise<boolean> {
  const set = await db()
    .update(artistPage)
    .set({ isOn, ...(isOn ? { wasOn: true } : {}), updatedAt: sql`${artistPage.updatedAt}` })
    .where(and(eq(artistPage.workspaceId, workspaceId), isNull(artistPage.takenDownAt)))
    .returning({ workspaceId: artistPage.workspaceId });
  return set.length > 0;
}

/** A link's picture for the artist themselves, also while the page is off. */
export async function findPartPicture(
  workspaceId: string,
  pictureId: string,
): Promise<{ storageKey: string; contentType: string } | null> {
  const [row] = await db()
    .select({
      storageKey: artistPagePart.pictureStorageKey,
      contentType: artistPagePart.pictureContentType,
    })
    .from(artistPagePart)
    .where(
      and(eq(artistPagePart.workspaceId, workspaceId), eq(artistPagePart.pictureId, pictureId)),
    );
  return row?.storageKey && row.contentType
    ? { storageKey: row.storageKey, contentType: row.contentType }
    : null;
}
