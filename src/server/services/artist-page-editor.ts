import "server-only";
import { randomBytes, randomInt } from "node:crypto";
import { env } from "@/lib/env";
import { readAddress, type AddressProblem } from "@/server/domain/artist-page/address";
import {
  draftOf,
  partPictureLimits,
  type EditorTrack,
  type ListenTrack,
  type PageInput,
  type PartDraft,
  type PartErrors,
} from "@/server/domain/artist-page/editor";
import { shortLine } from "@/server/domain/artist-page/looks";
import { addressFromName } from "@/server/domain/artist-page/made-address";
import type { PageNumbers } from "@/server/domain/artist-page/numbers";
import { publicUrlSchema } from "@/server/domain/artist-page/parts";
import { publicProfiles, type ArtistPageView } from "@/server/domain/artist-page/view";
import {
  artistPicturePath,
  isPictureId,
  PICTURE_CONTENT_TYPES,
  PICTURE_EXTENSIONS,
} from "@/server/domain/artist-picture";
import { cleanPicture } from "@/server/domain/picture-container";
import { localDateIn } from "@/server/domain/release-day";
import { isSoundCloudShortLink } from "@/server/domain/soundcloud-share";
import {
  findPartPicture,
  getEditablePage,
  listEditorTracks,
  setPageOn,
  storePage,
  type EditablePage,
  type PartPictureFile,
} from "@/server/repositories/artist-page-editor";
import {
  claimAddress,
  isAddressFree,
  listPageParts,
  mayHaveArtistPage,
  readPageNumbers,
} from "@/server/repositories/artist-pages";
import { getArtistPictureId } from "@/server/repositories/artist-picture";
import { getArtistProfile } from "@/server/repositories/artist-profile";
import { newStorageKey, writeUpload } from "@/server/storage/uploads";
import { listListenTracks } from "./artist-page-tracks";
import { hasBenefit } from "./plans";
import { publicImageResponse, removeImageFile } from "./public-image";
import { expandSoundCloudLink } from "./soundcloud";
import { systemMailAccount } from "./system-mail";

/* The artist's side of their page (ADR-0010). Callers have checked the sign-in and the workspace. */

/** Whether this workspace has artist pages at all, under `ARTIST_PAGES`. */
export const hasArtistPages = (workspaceId: string): Promise<boolean> =>
  mayHaveArtistPage(workspaceId, env().ARTIST_PAGES);

export interface PageEditorData {
  page: EditablePage;
  parts: PartDraft[];
  /** The id of the picture of each link that has one. */
  pictures: Record<string, string>;
  tracks: EditorTrack[];
  /** What comes from the artist's profile. */
  profile: Pick<ArtistPageView, "line" | "picture" | "profiles"> & {
    name: string | null;
    pictureId: string | null;
  };
  /** The day on the artist's clock. */
  today: string;
  numbers: PageNumbers;
  /** The artist's tracks that have a short, and whether the page plays it. */
  listenTracks: ListenTrack[];
}

export async function loadPageEditor(
  workspaceId: string,
  now: Date,
): Promise<PageEditorData | null> {
  const page = await getEditablePage(workspaceId);
  if (!page) return null;
  const { timeZone } = page;
  const today = localDateIn(now, timeZone);
  const [parts, profile, pictureId, numbers, listenTracks] = await Promise.all([
    listPageParts(workspaceId, { timeZone, now }),
    getArtistProfile(workspaceId),
    getArtistPictureId(workspaceId),
    readPageNumbers(workspaceId, today),
    listListenTracks(workspaceId, { address: page.address, timeZone, now }),
  ]);
  const tracks = await listEditorTracks(workspaceId, {
    onPage: parts.flatMap((part) => part.trackId ?? []),
    timeZone,
    now,
  });
  return {
    page,
    parts: parts.map(draftOf),
    pictures: Object.fromEntries(
      parts.flatMap((part) => (part.file ? [[part.id, part.file.id]] : [])),
    ),
    tracks,
    profile: {
      name: profile?.displayName ?? null,
      line: shortLine(profile?.bio ?? null),
      pictureId,
      picture: pictureId && artistPicturePath(pictureId),
      profiles: publicProfiles(profile?.links ?? {}),
    },
    today,
    numbers,
    listenTracks,
  };
}

/** Numbers of four digits, and longer ones when a name is very common. */
const FIRST_DIGITS = 4;
const MOST_DIGITS = 9;

/**
 * Makes the page, off and empty, with an address of LinkTrack's own making.
 * Every plan may have one of those; a name of the artist's choice goes
 * through `changeAddress`, which is the place to ask for more.
 */
export async function startPage(
  workspaceId: string,
  accountName: string,
  now = new Date(),
  pick: (digits: number) => number = (digits) => randomInt(10 ** (digits - 1), 10 ** digits),
): Promise<void> {
  const name = (await getArtistProfile(workspaceId))?.displayName ?? accountName;
  for (let digits = FIRST_DIGITS; digits <= MOST_DIGITS; digits++) {
    // Somebody who pressed twice has a page by now.
    if (await getEditablePage(workspaceId)) return;
    const address = addressFromName(name, pick(digits));
    if ((await claimAddress(workspaceId, address, now)) === "ok") return;
  }
  throw new Error("no free address for a new artist page");
}

export type AddressAnswer = "yours" | "free" | "taken" | AddressProblem;

/** For the line under the field while somebody types. */
export async function askAboutAddress(
  workspaceId: string,
  typed: string,
  now = new Date(),
): Promise<AddressAnswer> {
  const read = readAddress(typed);
  if (!read.ok) return read.error;
  const page = await getEditablePage(workspaceId);
  if (page?.address === read.address) return "yours";
  return (await isAddressFree(workspaceId, read.address, now)) ? "free" : "taken";
}

export type ChangeAddressResult =
  | { ok: true; address: string }
  | { ok: false; error: AddressProblem | "taken" | "tooMany" | "planNeeded" };

/** Choosing the name comes with Pro. An address that was chosen is never taken back. */
export const mayChooseAddress = (
  workspaceId: string,
  options: { now?: Date; plansOn?: boolean } = {},
): Promise<boolean> => hasBenefit(workspaceId, "ownAddress", options.now, options.plansOn);

/** An address of the artist's own choice. The one before leads to it for 90 days. */
export async function changeAddress(
  workspaceId: string,
  typed: string,
  { now = new Date(), plansOn }: { now?: Date; plansOn?: boolean } = {},
): Promise<ChangeAddressResult> {
  if (!(await mayChooseAddress(workspaceId, { now, plansOn }))) {
    return { ok: false, error: "planNeeded" };
  }
  const read = readAddress(typed);
  if (!read.ok) return read;
  const claimed = await claimAddress(workspaceId, read.address, now);
  return claimed === "ok" ? { ok: true, address: read.address } : { ok: false, error: claimed };
}

/**
 * Keeps the small square the artist's browser made of a picture. The server
 * does not trust that step: it reads the format and the size from the bytes,
 * and drops everything but the image.
 */
async function keepPicture(workspaceId: string, file: Blob): Promise<PartPictureFile | null> {
  if (file.size > partPictureLimits.maxBytes) return null;
  const picture = cleanPicture(new Uint8Array(await file.arrayBuffer()));
  const { sizePx, maxBytes } = partPictureLimits;
  if (!picture || picture.width !== sizePx || picture.height !== sizePx) return null;
  const written = await writeUpload(new Blob([new Uint8Array(picture.bytes)]).stream(), {
    maxBytes,
    keyFor: () => newStorageKey(workspaceId, PICTURE_EXTENSIONS[picture.format]),
  });
  if (!written.ok) return null;
  return {
    pictureId: randomBytes(16).toString("base64url"),
    pictureStorageKey: written.key,
    pictureContentType: PICTURE_CONTENT_TYPES[picture.format],
    pictureSizeBytes: written.sizeBytes,
  };
}

export type SavePageResult =
  | {
      ok: true;
      version: string;
      pictures: Record<string, string>;
      /** The full address that is stored now, for each short link. */
      opened: Record<string, string>;
    }
  | { ok: false; error: "changed" | "trackGone" | "picture" }
  /** What is wrong with the links of which part, as `readParts` says it. */
  | { ok: false; error: "links"; parts: Record<string, PartErrors> };

/** A page can have hundreds of links. SoundCloud is asked about this many at a time. */
const SHORT_LINKS_AT_ONCE = 8;

/** What each short SoundCloud link on the page opens. Every one is opened once. */
async function openShortLinks(
  { parts }: PageInput,
  openShort: typeof expandSoundCloudLink,
): Promise<ReadonlyMap<string, string>> {
  const links = parts.flatMap((part) => {
    if (part.kind === "link") return part.url;
    return part.kind === "shows" ? part.shows.flatMap((show) => show.url ?? []) : [];
  });
  const waiting = [...new Set(links.filter(isSoundCloudShortLink))];
  const opened = new Map<string, string>();
  const openNext = async (): Promise<void> => {
    for (let link = waiting.shift(); link !== undefined; link = waiting.shift()) {
      opened.set(link, await openShort(link));
    }
  };
  await Promise.all(Array.from({ length: SHORT_LINKS_AT_ONCE }, openNext));
  return opened;
}

/**
 * The page with the full address in place of each short SoundCloud link, which
 * is what the app on a phone gives. Only the full one tells whether the track
 * is private.
 */
async function withFullLinks(
  input: PageInput,
  openShort: typeof expandSoundCloudLink,
): Promise<
  | { ok: true; input: PageInput; opened: Record<string, string> }
  | { ok: false; parts: Record<string, PartErrors> }
> {
  const opened: Record<string, string> = {};
  const refused = new Map<string, "shortLink" | "privateLink">();
  for (const [short, address] of await openShortLinks(input, openShort)) {
    if (isSoundCloudShortLink(address)) refused.set(short, "shortLink");
    else if (!publicUrlSchema.safeParse(address).success) refused.set(short, "privateLink");
    else {
      // What follows the path says only who shared it.
      const { origin, pathname } = new URL(address);
      opened[short] = `${origin}${pathname}`;
    }
  }
  const wrong: Record<string, PartErrors> = {};
  const full = (url: string, partId: string, field: string): string => {
    const why = refused.get(url);
    if (why !== undefined) wrong[partId] = { ...wrong[partId], [field]: why };
    return opened[url] ?? url;
  };
  const parts = input.parts.map((part): PageInput["parts"][number] => {
    if (part.kind === "link") return { ...part, url: full(part.url, part.id, "url") };
    if (part.kind !== "shows") return part;
    const shows = part.shows.map((show, index) => ({
      ...show,
      url: show.url === null ? null : full(show.url, part.id, `shows.${index}.url`),
    }));
    return { ...part, shows };
  });
  return refused.size === 0
    ? { ok: true, input: { ...input, parts }, opened }
    : { ok: false, parts: wrong };
}

/** Saves the whole page. `files` has the new picture of each link that says it has one. */
export async function savePage(
  workspaceId: string,
  typed: PageInput,
  files: ReadonlyMap<string, Blob>,
  openShort: typeof expandSoundCloudLink = expandSoundCloudLink,
): Promise<SavePageResult> {
  const links = await withFullLinks(typed, openShort);
  if (!links.ok) return { ok: false, error: "links", parts: links.parts };
  const { input, opened } = links;
  const kept = new Map<string, PartPictureFile>();
  const dropKept = () =>
    Promise.all([...kept.values()].map((file) => removeImageFile(file.pictureStorageKey)));
  for (const part of input.parts) {
    if (part.kind !== "link" || part.picture !== "new") continue;
    const file = files.get(part.id);
    const picture = file ? await keepPicture(workspaceId, file) : null;
    if (!picture) {
      await dropKept();
      return { ok: false, error: "picture" };
    }
    kept.set(part.id, picture);
  }
  let stored: Awaited<ReturnType<typeof storePage>>;
  try {
    stored = await storePage(workspaceId, input, kept);
  } catch (error) {
    await dropKept();
    throw error;
  }
  if (!stored.ok) {
    await dropKept();
    return stored;
  }
  await Promise.all(stored.removedKeys.map(removeImageFile));
  return {
    ok: true,
    version: stored.version,
    pictures: Object.fromEntries([...kept].map(([id, file]) => [id, file.pictureId])),
    opened,
  };
}

/** Without a mailbox of its own, a server cannot ask anybody to confirm an address. */
export const mustConfirmEmail = (account: { emailVerified: boolean }): boolean =>
  !account.emailVerified && systemMailAccount(env()) !== null;

/** Shows the page to everybody, or to nobody. */
export async function turnPage(
  workspaceId: string,
  isOn: boolean,
  account: { emailVerified: boolean },
): Promise<{ ok: true } | { ok: false; error: "confirmEmail" | "takenDown" }> {
  if (isOn && mustConfirmEmail(account)) return { ok: false, error: "confirmEmail" };
  return (await setPageOn(workspaceId, isOn)) ? { ok: true } : { ok: false, error: "takenDown" };
}

export async function ownPartPicture(workspaceId: string, pictureId: string): Promise<Response> {
  return publicImageResponse(
    isPictureId(pictureId) ? await findPartPicture(workspaceId, pictureId) : null,
  );
}
