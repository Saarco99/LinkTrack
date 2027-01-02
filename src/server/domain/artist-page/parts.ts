import { z } from "zod";
import { calendarDaySchema } from "../calendar-day";
import { isPrivateLink, withoutPrivateLinks } from "../private-links";
import { isOutBy } from "../release-day";
import type { TrackStatus } from "../tracks";

/*
 * What an artist page is made of (ADR-0010). Pure rules, for the server and
 * for the preview in the editor: what shows today, and what never does.
 */

export const PART_KINDS = ["link", "release", "shows", "text", "booking", "listen"] as const;
export type PartKind = (typeof PART_KINDS)[number];

export const partLimits = {
  title: 80,
  note: 120,
  text: 1000,
  url: 2000,
  email: 254,
  place: 100,
  shows: 50,
  /** Parts on one page. */
  parts: 40,
} as const;

/** An address on the web: https, a real host name, and no name or password in it. */
const webAddressSchema = z
  .string()
  .max(partLimits.url, { error: "tooLong" })
  .pipe(z.url({ protocol: /^https$/, hostname: z.regexes.domain, error: "invalidUrl" }))
  .refine((url) => URL.canParse(url) && new URL(url).username === "", { error: "invalidUrl" });

/** One that everybody may be sent to: it opens nothing that was meant for a few. */
export const publicUrlSchema = webAddressSchema.refine((url) => !isPrivateLink(url), {
  error: "privateLink",
});

const isPublicUrl = (url: string | null): url is string => publicUrlSchema.safeParse(url).success;

/** One date. It has no hour and no time zone: it is the day at the place of the show. */
export const showSchema = z.object({
  date: calendarDaySchema,
  place: z.string().min(1).max(partLimits.place),
  city: z.string().max(partLimits.place).nullable(),
  /** Where tickets are sold. */
  url: webAddressSchema.nullable(),
});
export type Show = z.infer<typeof showSchema>;

/** Dates from the database, checked again: a damaged one is left out. */
export const showsSchema = z
  .array(z.unknown())
  .catch([])
  .transform((rows) =>
    rows.flatMap((row) => {
      const show = showSchema.safeParse(row);
      return show.success ? [show.data] : [];
    }),
  );

/** What a release on the page takes from its track, at this moment. */
export interface PartTrack {
  title: string;
  isOut: boolean;
  /** A shop we do not know, without a name from the artist, has none. */
  stores: { name: string | null; url: string }[];
}

/** A track that visitors can hear a short of. */
export interface HeardTrack {
  id: string;
  title: string;
  /** Where its sound comes from, on this server. */
  sound: string;
  seconds: number;
}

/** A part as it is stored, and as the editor holds it. */
export interface PagePart {
  id: string;
  kind: PartKind;
  isOn: boolean;
  /** The one link that stands out. */
  standsOut: boolean;
  /** Calendar days on the artist's clock, both included. */
  showFrom: string | null;
  hideAfter: string | null;
  title: string | null;
  /** The small line, or all the words of a text. */
  note: string | null;
  url: string | null;
  email: string | null;
  shows: Show[];
  /** Where its picture is, for a link or a release. */
  picture: string | null;
  track: PartTrack | null;
  /** What can be heard at this moment. Nothing of it is stored with the part. */
  heard: HeardTrack[];
}

interface ShownBase<Kind extends PartKind> {
  id: string;
  kind: Kind;
}
/** What visitors get, and nothing else of the part. */
export type ShownPart =
  | (ShownBase<"link"> & {
      title: string;
      note: string | null;
      url: string;
      picture: string | null;
      standsOut: boolean;
    })
  | (ShownBase<"release"> & {
      title: string;
      note: string | null;
      picture: string | null;
      stores: PartTrack["stores"];
    })
  | (ShownBase<"shows"> & { title: string; shows: Show[] })
  | (ShownBase<"text"> & { title: string | null; text: string })
  /** The address itself stays on the server until somebody asks for it. */
  | (ShownBase<"booking"> & { title: string })
  | (ShownBase<"listen"> & { title: string; tracks: HeardTrack[] });
export type ShownPartOf<Kind extends PartKind> = Extract<ShownPart, { kind: Kind }>;

/** Whether a part is on the page on this day. */
export function isShownOn(
  part: Pick<PagePart, "isOn" | "showFrom" | "hideAfter">,
  today: string,
): boolean {
  return (
    part.isOn &&
    (part.showFrom === null || part.showFrom <= today) &&
    (part.hideAfter === null || part.hideAfter >= today)
  );
}

/** Where the day ends last, a date lasts until 12:00 UTC of the next one. */
const LAST_PLACE_ON_EARTH_MS = 12 * 60 * 60 * 1000;

/** The dates that are not over anywhere on Earth, the next one first. */
export function comingShows(shows: readonly Show[], now: Date): Show[] {
  const lastDay = new Date(now.getTime() - LAST_PLACE_ON_EARTH_MS).toISOString().slice(0, 10);
  return shows
    .filter((show) => show.date >= lastDay)
    .sort((a, b) => a.date.localeCompare(b.date) || a.place.localeCompare(b.place));
}

/**
 * Whether the public may know about the track. Asked at every view and every
 * picture: an artist can take a release back. A date that is still to come
 * wins over a status that was set too early.
 */
export function trackIsOut(
  track: {
    status: TrackStatus;
    releaseDate: string | null;
    archivedAt: Date | null;
    isSample: boolean;
  },
  timeZone: string,
  now: Date,
): boolean {
  return (
    track.status === "released" &&
    track.archivedAt === null &&
    !track.isSample &&
    (track.releaseDate === null || isOutBy(track.releaseDate, timeZone, now))
  );
}

/** Words as everybody may read them. They can be stored from before links were checked. */
const publicWords = (text: string | null): string | null =>
  text === null ? null : withoutPrivateLinks(text) || null;

/** The parts visitors see now, with only what they may see of each. */
export function shownParts(
  parts: readonly PagePart[],
  { today, now }: { today: string; now: Date },
): ShownPart[] {
  return parts.flatMap((part): ShownPart[] => {
    if (!isShownOn(part, today)) return [];
    const { id, kind, url, picture, track } = part;
    const [title, note] = [publicWords(part.title), publicWords(part.note)];
    switch (kind) {
      case "link":
        return title && isPublicUrl(url)
          ? [{ id, kind, title, note, url, picture, standsOut: part.standsOut }]
          : [];
      case "release":
        return track?.isOut
          ? [
              {
                id,
                kind,
                title: track.title,
                note,
                picture,
                stores: track.stores.filter((store) => isPublicUrl(store.url)),
              },
            ]
          : [];
      case "shows": {
        const shows = comingShows(part.shows, now).flatMap((show) => {
          const place = publicWords(show.place);
          const tickets = isPublicUrl(show.url) ? show.url : null;
          return place ? [{ ...show, place, city: publicWords(show.city), url: tickets }] : [];
        });
        return title && shows.length > 0 ? [{ id, kind, title, shows }] : [];
      }
      case "text":
        return note ? [{ id, kind, title, text: note }] : [];
      case "booking":
        return title && part.email ? [{ id, kind, title }] : [];
      case "listen":
        return title && part.heard.length > 0 ? [{ id, kind, title, tracks: part.heard }] : [];
    }
  });
}
