import "server-only";
import { env } from "@/lib/env";
import { addressProblem } from "@/server/domain/artist-page/address";
import { shortLine } from "@/server/domain/artist-page/looks";
import { shownParts } from "@/server/domain/artist-page/parts";
import { pagePath, publicProfiles, type ArtistPageView } from "@/server/domain/artist-page/view";
import { artistPicturePath } from "@/server/domain/artist-picture";
import { localDateIn } from "@/server/domain/release-day";
import {
  findPageByAddress,
  listPageParts,
  type StoredPagePart,
} from "@/server/repositories/artist-pages";
import { serveArtwork } from "./listening-media";
import { publicImageResponse } from "./public-image";

export interface PublicPage {
  kind: "page";
  view: ArtistPageView;
  /** Whether search engines may list it: not while only admins try the pages. */
  listed: boolean;
}

/** Where a part's picture is for visitors. A new picture has a new address, so browsers may keep it. */
const picturePath = (address: string, part: StoredPagePart): string | null =>
  part.file || part.artworkUrl
    ? `${pagePath(address)}/picture/${part.id}${part.file ? `?v=${part.file.id}` : ""}`
    : null;

interface OpenedPage {
  page: PublicPage;
  parts: StoredPagePart[];
}

/** One page with all it shows at this moment; every picture and every booking asks again. */
async function openPage(
  address: string,
  now: Date,
): Promise<OpenedPage | { kind: "moved"; address: string } | null> {
  const mode = env().ARTIST_PAGES;
  if (addressProblem(address) === "characters") return null;
  const found = await findPageByAddress(address, { mode, now });
  if (!found) return null;
  if (found.address !== address) return { kind: "moved", address: found.address };
  const { workspaceId, timeZone, look, accent } = found;
  const parts = await listPageParts(workspaceId, { timeZone, now });
  return {
    page: {
      kind: "page",
      listed: mode === "open",
      view: {
        address,
        name: found.name ?? `@${address}`,
        line: shortLine(found.bio),
        picture: found.pictureId && artistPicturePath(found.pictureId),
        profiles: publicProfiles(found.links),
        look,
        accent,
        parts: shownParts(
          parts.map((part) => ({ ...part, picture: picturePath(address, part) })),
          { today: localDateIn(now, timeZone), now },
        ),
      },
    },
    parts,
  };
}

/** What visitors of an address get, where the page went, or null for every other reason. */
export async function findArtistPage(
  address: string,
  now = new Date(),
): Promise<PublicPage | { kind: "moved"; address: string } | null> {
  const opened = await openPage(address, now);
  return opened && "page" in opened ? opened.page : opened;
}

/** A part that visitors see now, with what the server knows of it. */
async function openPart(
  address: string,
  partId: string,
  now: Date,
): Promise<{ page: PublicPage; part: StoredPagePart } | null> {
  const opened = await openPage(address, now);
  if (!opened || !("page" in opened)) return null;
  const part = opened.parts.find((one) => one.id === partId);
  const isShown = opened.page.view.parts.some((one) => one.id === partId);
  return part && isShown ? { page: opened.page, part } : null;
}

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
  const opened = await openPart(address, partId, now);
  if (opened?.part.artworkUrl) return serveArtwork(opened.part.artworkUrl, fetchImpl);
  return publicImageResponse(opened?.part.file ?? null);
}
