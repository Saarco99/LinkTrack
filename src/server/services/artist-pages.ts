import "server-only";
import { createHash } from "node:crypto";
import { env } from "@/lib/env";
import { addressProblem } from "@/server/domain/artist-page/address";
import { shortLine } from "@/server/domain/artist-page/looks";
import { shownParts } from "@/server/domain/artist-page/parts";
import { pagePath, publicProfiles, type ArtistPageView } from "@/server/domain/artist-page/view";
import { artistPicturePath } from "@/server/domain/artist-picture";
import { localDateIn } from "@/server/domain/release-day";
import {
  findPageByAddress,
  findTakenDownPage,
  listPageParts,
  type FoundArtistPage,
  type StoredPagePart,
} from "@/server/repositories/artist-pages";
import { listListenTracks } from "./artist-page-tracks";
import { serveArtwork } from "./listening-media";
import { publicImageResponse } from "./public-image";

export interface PublicPage {
  kind: "page";
  view: ArtistPageView;
  /** The artist's own picture, which `view` has as an address. */
  pictureId: string | null;
  /** Whether search engines may list it: not while only admins and testers have pages. */
  listed: boolean;
}

/** A part's picture below a folder. A new picture has a new address, so browsers may keep it. */
const picturePath = (folder: string, part: StoredPagePart): string | null =>
  part.file || part.artworkUrl
    ? `${folder}/picture/${part.id}${part.file ? `?v=${part.file.id}` : ""}`
    : null;

interface OpenedPage {
  page: PublicPage;
  parts: StoredPagePart[];
}

/** A page with all it shows at this moment. */
async function readPage(
  found: FoundArtistPage,
  options: { now: Date; listed: boolean; pictures: string },
): Promise<OpenedPage> {
  const { workspaceId, address, timeZone, look, accent } = found;
  const { now, listed, pictures } = options;
  const stored = await listPageParts(workspaceId, { timeZone, now });
  const heard = stored.some((part) => part.kind === "listen")
    ? (await listListenTracks(workspaceId, { address, timeZone, now })).flatMap(
        (track) => track.heard ?? [],
      )
    : [];
  const parts = stored.map((part) => (part.kind === "listen" ? { ...part, heard } : part));
  return {
    page: {
      kind: "page",
      listed,
      pictureId: found.pictureId,
      view: {
        address,
        name: found.name ?? `@${address}`,
        line: shortLine(found.bio),
        picture: found.pictureId && artistPicturePath(found.pictureId),
        profiles: publicProfiles(found.links),
        look,
        accent,
        parts: shownParts(
          parts.map((part) => ({ ...part, picture: picturePath(pictures, part) })),
          { today: localDateIn(now, timeZone), now },
        ),
      },
    },
    parts,
  };
}

/** The page for visitors; every picture and every booking asks again. */
async function openPage(
  address: string,
  now: Date,
): Promise<OpenedPage | { kind: "moved"; address: string } | null> {
  const mode = env().ARTIST_PAGES;
  if (addressProblem(address) === "characters") return null;
  const found = await findPageByAddress(address, { mode, now });
  if (!found) return null;
  if (found.address !== address) return { kind: "moved", address: found.address };
  return readPage(found, { now, listed: mode === "open", pictures: pagePath(address) });
}

/** Where an admin finds a page that was taken down. */
export const takenDownPath = (workspaceId: string): string => `/admin/artist-pages/${workspaceId}`;

/** A page that was taken down, as it is now, for the admin who may bring it back. */
async function openTakenDown(workspaceId: string, now: Date): Promise<OpenedPage | null> {
  const found = await findTakenDownPage(workspaceId);
  if (!found) return null;
  return readPage(found, { now, listed: false, pictures: takenDownPath(workspaceId) });
}

export const findPageForAdmin = async (
  workspaceId: string,
  now = new Date(),
): Promise<PublicPage | null> => (await openTakenDown(workspaceId, now))?.page ?? null;

export const takenDownPicture = async (
  workspaceId: string,
  partId: string,
  fetchImpl: typeof fetch = fetch,
  now = new Date(),
): Promise<Response> =>
  pictureOf(partOf(await openTakenDown(workspaceId, now), partId)?.part, fetchImpl);

/** What visitors of an address get, where the page went, or null for every other reason. */
export async function findArtistPage(
  address: string,
  now = new Date(),
): Promise<PublicPage | { kind: "moved"; address: string } | null> {
  const opened = await openPage(address, now);
  return opened && "page" in opened ? opened.page : opened;
}

/** Whether visitors hear this track on the page at this moment. */
export async function isHeardOn(
  address: string,
  entryId: string,
  now = new Date(),
): Promise<boolean> {
  const page = await findArtistPage(address, now);
  return (
    page?.kind === "page" &&
    page.view.parts.some(
      (part) => part.kind === "listen" && part.tracks.some((track) => track.id === entryId),
    )
  );
}

/** A part that is on the page now, with what the server knows of it. */
function partOf(
  opened: OpenedPage | null,
  partId: string,
): { page: PublicPage; part: StoredPagePart } | null {
  const part = opened?.parts.find((one) => one.id === partId);
  const isShown = opened?.page.view.parts.some((one) => one.id === partId);
  return opened && part && isShown ? { page: opened.page, part } : null;
}

async function openPart(address: string, partId: string, now: Date) {
  const opened = await openPage(address, now);
  return partOf(opened && "page" in opened ? opened : null, partId);
}

const pictureOf = (part: StoredPagePart | undefined, fetchImpl: typeof fetch): Promise<Response> =>
  part?.artworkUrl
    ? serveArtwork(part.artworkUrl, fetchImpl)
    : publicImageResponse(part?.file ?? null);

/** The address for bookings, for somebody who pressed the button. */
export async function askForBooking(
  address: string,
  partId: string,
  now = new Date(),
): Promise<{ page: PublicPage; email: string } | null> {
  const opened = await openPart(address, partId, now);
  return opened?.part.kind === "booking" && opened.part.email
    ? { page: opened.page, email: opened.part.email }
    : null;
}

/** The picture of a link or the cover of a release, from this server. */
export async function artistPagePicture(
  address: string,
  partId: string,
  fetchImpl: typeof fetch = fetch,
  now = new Date(),
): Promise<Response> {
  return pictureOf((await openPart(address, partId, now))?.part, fetchImpl);
}

/** Higher after a change of how the picture in chats looks, so that they ask for it again. */
const CARD_DESIGN = 1;

/** What the picture in chats shows, in short: another picture has another address. */
export const cardVersion = ({ view, pictureId }: PublicPage): string => {
  const { address, name, line, look, accent } = view;
  return createHash("sha256")
    .update(JSON.stringify([CARD_DESIGN, address, name, line, look, accent, pictureId]))
    .digest("base64url")
    .slice(0, 12);
};

/** Where the picture is that a chat shows with the page (`artist-page-card.ts`). */
export const cardPath = (page: PublicPage): string =>
  `${pagePath(page.view.address)}/card?v=${cardVersion(page)}`;
