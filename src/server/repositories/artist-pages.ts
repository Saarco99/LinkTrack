import "server-only";
import {
  and,
  asc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  or,
  sql,
  type SQL,
  type SQLWrapper,
} from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  artistPage,
  artistPageAddress,
  artistPageDay,
  artistPagePart,
  artistPicture,
  artistProfile,
  track,
  trackReleaseLink,
  user,
  workspace,
  workspaceMember,
  type ArtistLinks,
} from "@/server/db/schema";
import { PLATFORM_ADMIN_ROLE } from "@/server/domain/admin-access";
import { ADDRESSES_A_PAGE, heldSince } from "@/server/domain/artist-page/address";
import { DEFAULT_ACCENT, type PageLook } from "@/server/domain/artist-page/looks";
import type { ArtistPageMode } from "@/server/domain/artist-page/mode";
import type { PageNumbers } from "@/server/domain/artist-page/numbers";
import { showsSchema, trackIsOut, type PagePart } from "@/server/domain/artist-page/parts";
import type { HexColor } from "@/server/domain/color";
import { releaseButtonName } from "@/server/domain/release-day";
import { reportTrackName } from "@/server/domain/release-report";
import { workspaceSuspendedCondition } from "./platform-access";
import { testerCondition } from "./testers";

/** Who may have a page now: nobody, the workspaces of admins and testers, or everybody. */
function allowedCondition(mode: ArtistPageMode, workspaceId: SQLWrapper | string): SQL {
  if (mode === "off") return sql`false`;
  const active = sql`not ${workspaceSuspendedCondition(workspaceId)}`;
  if (mode === "open") return active;
  return sql`${active} and exists (
    select 1 from ${workspaceMember}
    inner join ${user} on ${user.id} = ${workspaceMember.userId}
    where ${workspaceMember.workspaceId} = ${workspaceId}
      and ${user.suspendedAt} is null
      and (${user.platformRole} = ${PLATFORM_ADMIN_ROLE} or ${testerCondition("artistPages")})
  )`;
}

export async function mayHaveArtistPage(
  workspaceId: string,
  mode: ArtistPageMode,
): Promise<boolean> {
  const [row] = await db()
    .select({ id: workspace.id })
    .from(workspace)
    .where(and(eq(workspace.id, workspaceId), allowedCondition(mode, workspace.id)));
  return row !== undefined;
}

export interface FoundArtistPage {
  workspaceId: string;
  /** Its address of now, which can be another one than it was asked for. */
  address: string;
  look: PageLook;
  accent: HexColor;
  timeZone: string;
  name: string | null;
  bio: string | null;
  links: ArtistLinks;
  pictureId: string | null;
}

/** Visitors see it: the artist turned it on, no admin took it down, and the artist may have one. */
export const shownCondition = (mode: ArtistPageMode): SQL =>
  sql`(${artistPage.isOn} and ${artistPage.takenDownAt} is null
    and ${allowedCondition(mode, artistPage.workspaceId)})`;

async function findPage(where: SQL | undefined): Promise<FoundArtistPage | null> {
  const [row] = await db()
    .select({
      workspaceId: artistPage.workspaceId,
      address: artistPageAddress.address,
      look: artistPage.look,
      accent: artistPage.accent,
      timeZone: workspace.timezone,
      name: artistProfile.displayName,
      bio: artistProfile.bio,
      links: artistProfile.links,
      pictureId: artistPicture.publicId,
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
    .leftJoin(artistProfile, eq(artistProfile.workspaceId, artistPage.workspaceId))
    .leftJoin(artistPicture, eq(artistPicture.workspaceId, artistPage.workspaceId))
    .where(where);
  return row ? { ...row, links: row.links ?? {} } : null;
}

/**
 * The page behind an address, when visitors may see it now. An address that
 * nobody has, a page that is off or taken down and an artist who may not have
 * one give the same answer.
 */
export async function findPageByAddress(
  address: string,
  { mode, now }: { mode: ArtistPageMode; now: Date },
): Promise<FoundArtistPage | null> {
  if (mode === "off") return null;
  const asked = db()
    .select({ workspaceId: artistPageAddress.workspaceId })
    .from(artistPageAddress)
    .where(
      and(
        eq(artistPageAddress.address, address),
        or(isNull(artistPageAddress.replacedAt), gt(artistPageAddress.replacedAt, heldSince(now))),
      ),
    );
  return findPage(and(inArray(artistPage.workspaceId, asked), shownCondition(mode)));
}

/** A page that an admin took down, for the admin who looks at it again. Nobody else gets it. */
export const findTakenDownPage = (workspaceId: string): Promise<FoundArtistPage | null> =>
  findPage(and(eq(artistPage.workspaceId, workspaceId), isNotNull(artistPage.takenDownAt)));

/** A part with what only the server needs of it. */
export interface StoredPagePart extends PagePart {
  /** The link's own picture. */
  file: { id: string; storageKey: string; contentType: string } | null;
  trackId: string | null;
  /** The cover of the track, wherever the artist keeps it. Only for a track that is out. */
  artworkUrl: string | null;
}

/** All parts of a page, top to bottom, with its tracks as they are at this moment. */
export async function listPageParts(
  workspaceId: string,
  { timeZone, now }: { timeZone: string; now: Date },
): Promise<StoredPagePart[]> {
  const ofWorkspace = eq(artistPagePart.workspaceId, workspaceId);
  const [rows, stores] = await Promise.all([
    db()
      .select({ part: artistPagePart, track })
      .from(artistPagePart)
      .leftJoin(
        track,
        and(
          eq(track.workspaceId, artistPagePart.workspaceId),
          eq(track.id, artistPagePart.trackId),
        ),
      )
      .where(ofWorkspace)
      .orderBy(asc(artistPagePart.position), asc(artistPagePart.id)),
    db()
      .selectDistinct({
        trackId: trackReleaseLink.trackId,
        position: trackReleaseLink.position,
        url: trackReleaseLink.url,
        label: trackReleaseLink.label,
      })
      .from(trackReleaseLink)
      .innerJoin(
        artistPagePart,
        and(
          eq(artistPagePart.workspaceId, trackReleaseLink.workspaceId),
          eq(artistPagePart.trackId, trackReleaseLink.trackId),
        ),
      )
      .where(ofWorkspace)
      .orderBy(asc(trackReleaseLink.trackId), asc(trackReleaseLink.position)),
  ]);
  return rows.map(({ part, track: of }) => {
    const isOut = of !== null && trackIsOut(of, timeZone, now);
    const { pictureId, pictureStorageKey, pictureContentType } = part;
    return {
      id: part.id,
      kind: part.kind,
      isOn: part.isOn,
      standsOut: part.standsOut,
      showFrom: part.showFrom,
      hideAfter: part.hideAfter,
      title: part.title,
      note: part.note,
      url: part.url,
      email: part.email,
      shows: showsSchema.parse(part.shows),
      picture: null,
      heard: [],
      trackId: part.trackId,
      track: of && {
        title: reportTrackName(of),
        isOut,
        stores: stores
          .filter((store) => store.trackId === of.id)
          .map((store) => ({ name: releaseButtonName(store), url: store.url })),
      },
      artworkUrl: isOut ? of.artworkUrl : null,
      file:
        pictureId && pictureStorageKey && pictureContentType
          ? { id: pictureId, storageKey: pictureStorageKey, contentType: pictureContentType }
          : null,
    };
  });
}

export type ClaimResult = "ok" | "taken" | "tooMany";

class AddressTaken extends Error {}

/**
 * Gives a page its address, and makes the page when there is none. The
 * primary key decides between two people who want one name at the same moment.
 * The address before it stays with the page for 90 days, unless the page was
 * never on: then nobody knows it.
 */
export async function claimAddress(
  workspaceId: string,
  address: string,
  now: Date,
): Promise<ClaimResult> {
  const stillHeld = gt(artistPageAddress.replacedAt, heldSince(now));
  const ofWorkspace = eq(artistPageAddress.workspaceId, workspaceId);
  try {
    return await db().transaction(async (tx): Promise<ClaimResult> => {
      await tx
        .insert(artistPage)
        .values({ workspaceId, accent: DEFAULT_ACCENT })
        .onConflictDoNothing();
      // Two requests for one page take turns.
      const [page] = await tx
        .select({ wasOn: artistPage.wasOn })
        .from(artistPage)
        .where(eq(artistPage.workspaceId, workspaceId))
        .for("update");
      const own = await tx
        .select({ address: artistPageAddress.address, replacedAt: artistPageAddress.replacedAt })
        .from(artistPageAddress)
        .where(and(ofWorkspace, or(isNull(artistPageAddress.replacedAt), stillHeld)));
      if (own.some((one) => one.address === address && one.replacedAt === null)) return "ok";

      const current = and(ofWorkspace, isNull(artistPageAddress.replacedAt));
      if (page?.wasOn) {
        const isNew = !own.some((one) => one.address === address);
        if (isNew && own.length >= ADDRESSES_A_PAGE) return "tooMany";
        await tx.update(artistPageAddress).set({ replacedAt: now }).where(current);
      } else {
        await tx.delete(artistPageAddress).where(current);
      }
      const [claimed] = await tx
        .insert(artistPageAddress)
        .values({ address, workspaceId })
        .onConflictDoUpdate({
          target: artistPageAddress.address,
          set: { workspaceId, replacedAt: null, createdAt: now },
          // Our own of before, or one that nobody holds any more.
          setWhere: and(
            isNotNull(artistPageAddress.replacedAt),
            or(ofWorkspace, lte(artistPageAddress.replacedAt, heldSince(now))),
          ),
        })
        .returning({ address: artistPageAddress.address });
      if (!claimed) throw new AddressTaken();
      return "ok";
    });
  } catch (error) {
    if (error instanceof AddressTaken) return "taken";
    throw error;
  }
}

/** For the answer while somebody types. Only `claimAddress` decides. */
export async function isAddressFree(
  workspaceId: string,
  address: string,
  now: Date,
): Promise<boolean> {
  const [row] = await db()
    .select({ address: artistPageAddress.address })
    .from(artistPageAddress)
    .where(
      and(
        eq(artistPageAddress.address, address),
        ne(artistPageAddress.workspaceId, workspaceId),
        or(isNull(artistPageAddress.replacedAt), gt(artistPageAddress.replacedAt, heldSince(now))),
      ),
    );
  return row === undefined;
}

/** Forgets addresses that lead nowhere any more. */
export async function deleteExpiredAddresses(now: Date): Promise<void> {
  await db()
    .delete(artistPageAddress)
    .where(lte(artistPageAddress.replacedAt, heldSince(now)));
}

type PageDayNumbers = Pick<typeof artistPageDay.$inferInsert, "visitors" | "plays" | "soundBytes">;

/** Adds to the numbers of a day on the artist's clock. */
export async function addToPageDay(
  workspaceId: string,
  day: string,
  { visitors = 0, plays = 0, soundBytes = 0 }: PageDayNumbers,
): Promise<void> {
  await db()
    .insert(artistPageDay)
    .values({ workspaceId, day, visitors, plays, soundBytes })
    .onConflictDoUpdate({
      target: [artistPageDay.workspaceId, artistPageDay.day],
      set: {
        visitors: sql`${artistPageDay.visitors} + excluded.visitors`,
        plays: sql`${artistPageDay.plays} + excluded.plays`,
        soundBytes: sql`${artistPageDay.soundBytes} + excluded.sound_bytes`,
      },
    });
}

/** What the sound of a page weighed on a day. */
export async function readPageSoundBytes(workspaceId: string, day: string): Promise<number> {
  const [row] = await db()
    .select({ bytes: artistPageDay.soundBytes })
    .from(artistPageDay)
    .where(and(eq(artistPageDay.workspaceId, workspaceId), eq(artistPageDay.day, day)));
  return row?.bytes ?? 0;
}

/** How many came, and how often they heard something. `today` is the day on the artist's clock. */
export async function readPageNumbers(workspaceId: string, today: string): Promise<PageNumbers> {
  const sum = (of: "visitors" | "plays", days: number) =>
    sql<number>`coalesce(sum(${artistPageDay[of]}) filter (where ${artistPageDay.day} > ${today}::date - ${days}::int), 0)`.mapWith(
      Number,
    );
  const both = (of: "visitors" | "plays") => ({ today: sum(of, 1), month: sum(of, 28) });
  const [row] = await db()
    .select({ visitors: both("visitors"), plays: both("plays") })
    .from(artistPageDay)
    .where(and(eq(artistPageDay.workspaceId, workspaceId), lte(artistPageDay.day, today)));
  const none = { today: 0, month: 0 };
  return row ?? { visitors: none, plays: none };
}

/** A year to compare with, and a month more. */
const PAGE_DAYS_KEPT = 400;

export async function deleteOldPageDays(now: Date): Promise<void> {
  const last = new Date(now.getTime() - PAGE_DAYS_KEPT * 24 * 60 * 60 * 1000);
  await db()
    .delete(artistPageDay)
    .where(lt(artistPageDay.day, last.toISOString().slice(0, 10)));
}
