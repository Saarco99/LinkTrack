import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { ImageResponse } from "next/og";
import sharp, { type Sharp } from "sharp";
import { artistPageCard, PHOTO_SIZES, type CardPhoto } from "@/components/artist-page/card";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { CARD_SIZE, readCardFont, type CardFont } from "@/server/domain/artist-page/card";
import type { PageLook } from "@/server/domain/artist-page/looks";
import type { ArtistPageView } from "@/server/domain/artist-page/view";
import { findArtistPicture } from "@/server/repositories/artist-picture";
import { uploadPath } from "@/server/storage/uploads";
import { cardVersion, findArtistPage, type PublicPage } from "./artist-pages";

/*
 * The picture that a chat shows with the address of an artist page (ADR-0010).
 * It is drawn on this server, and no other host is asked for anything.
 */

const log = logger.child({ component: "artist-page-card" });

/** About 60 KB each. Drawing one takes longer than everything else on the page. */
const KEPT = 50;
const kept = new Map<string, Promise<Buffer>>();

interface LoadedFont {
  font: CardFont;
  data: Buffer;
}
let fonts: Promise<Record<"poster" | "sans" | "more", LoadedFont>> | null = null;

/** The typefaces of the page, in the one kind of file that the drawing reads. */
async function loadFonts() {
  const folder = path.join(process.cwd(), "public", "fonts");
  const load = async (name: string, file: string): Promise<LoadedFont> => {
    const data = await readFile(path.join(folder, file));
    return { data, font: readCardFont(name, data) };
  };
  const [poster, sans, more] = await Promise.all([
    load("Anton", "anton-card-v1.ttf"),
    load("Instrument Sans", "instrument-sans-bold-card-v1.ttf"),
    load("Open Sans", "open-sans-bold-card-v1.ttf"),
  ]);
  return { poster, sans, more };
}

/** The bytes of the artist's picture, or null without one. */
async function pictureBytes(pictureId: string | null): Promise<Buffer | null> {
  const stored = pictureId && (await findArtistPicture(pictureId));
  return stored ? readFile(uploadPath(stored.storageKey)) : null;
}

/** The photo as a look has it. WebP, which most browsers make here, cannot be drawn as it is. */
async function photoFor(file: Buffer, look: PageLook): Promise<CardPhoto> {
  const asUrl = async (picture: Sharp) =>
    `data:image/jpeg;base64,${(await picture.jpeg({ quality: 90 }).toBuffer()).toString("base64")}`;
  const [photo, glow] = await Promise.all([
    asUrl(sharp(file).resize(PHOTO_SIZES[look])),
    asUrl(sharp(file).resize(CARD_SIZE).blur(70).modulate({ saturation: 1.15 })),
  ]);
  return { photo, glow };
}

export async function drawCard(
  view: ArtistPageView,
  { file, host }: { file: Buffer | null; host: string },
): Promise<Buffer> {
  fonts ??= loadFonts();
  const { poster, sans, more } = await fonts;
  const drawn = new ImageResponse(
    artistPageCard(view, {
      fonts: { poster: poster.font, sans: sans.font, more: more.font },
      picture: file && (await photoFor(file, view.look)),
      host,
    }),
    {
      ...CARD_SIZE,
      fonts: [poster, sans, more].map(({ font, data }) => ({
        name: font.name,
        data: new Uint8Array(data).buffer,
        weight: 700 as const,
        style: "normal" as const,
      })),
    },
  );
  // A tenth of the size of a PNG: chats leave out a picture that is too heavy.
  return sharp(Buffer.from(await drawn.arrayBuffer()))
    .jpeg({ quality: 84 })
    .toBuffer();
}

async function draw({ view, pictureId }: PublicPage): Promise<Buffer> {
  const { host } = new URL(env().APP_URL);
  try {
    return await drawCard(view, { file: await pictureBytes(pictureId), host });
  } catch (error) {
    log.warn("the photo could not be used for the picture in chats", { error });
    return drawCard(view, { file: null, host });
  }
}

let last: Promise<unknown> = Promise.resolve();
/** One after the other, because drawing keeps the server busy. */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const next = last.then(work, work);
  last = next.catch(() => undefined);
  return next;
}

function cardOf(page: PublicPage): Promise<Buffer> {
  const version = cardVersion(page);
  const before = kept.get(version);
  if (before) return before;
  const card = inTurn(() => draw(page));
  kept.set(version, card);
  card.catch(() => kept.delete(version));
  for (const oldest of kept.keys()) {
    if (kept.size <= KEPT) break;
    kept.delete(oldest);
  }
  return card;
}

/** The picture of the page that is at this address now, or null for every reason not to show one. */
export async function findArtistPageCard(
  address: string,
  now = new Date(),
): Promise<Buffer | null> {
  const page = await findArtistPage(address, now);
  return page?.kind === "page" ? cardOf(page) : null;
}
