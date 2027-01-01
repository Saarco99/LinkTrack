import { z } from "zod";
import type { TrackStatus } from "./tracks";

/*
 * Release day (maintainer design, 2026-12-22): the artist marks a track as
 * out, today or ahead, with up to four public links. Pure rules only; the
 * service in services/release-day.ts stores and switches.
 */

export const MAX_RELEASE_LINKS = 4;
export const RELEASE_LABEL_MAX = 40;
export const RELEASE_URL_MAX = 2000;

/** Field names of the form, row by row: url1, label1, … url4, label4. */
export const RELEASE_DAY_FIELDS = [
  "releaseDate",
  ...Array.from({ length: MAX_RELEASE_LINKS }, (_, index) => [
    `url${index + 1}`,
    `label${index + 1}`,
  ]).flat(),
] as const;

/**
 * Known stores and services, by the host their links use. A host matches
 * itself and its subdomains, so `open.spotify.com` and `artist.bandcamp.com`
 * are found, and `spotify.com.example.com` is not.
 */
const STORES: readonly (readonly [name: string, hosts: readonly string[]])[] = [
  ["Spotify", ["spotify.com", "spotify.link"]],
  ["Apple Music", ["music.apple.com", "itunes.apple.com"]],
  ["Beatport", ["beatport.com"]],
  ["Bandcamp", ["bandcamp.com"]],
  ["SoundCloud", ["soundcloud.com", "on.soundcloud.com"]],
  ["YouTube", ["youtube.com", "youtu.be"]],
  ["Tidal", ["tidal.com"]],
  ["Deezer", ["deezer.com", "deezer.page.link"]],
  ["Traxsource", ["traxsource.com"]],
  ["Juno Download", ["junodownload.com"]],
];

/** The store a public link points to, or null for any other address. */
export function storeNameOf(url: string): string | null {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  const found = STORES.find(([, hosts]) =>
    hosts.some((known) => host === known || host.endsWith(`.${known}`)),
  );
  return found ? found[0] : null;
}

/**
 * A button's name: the artist's own, else the store's. Null means the
 * page's word for "Listen", which the caller translates.
 */
export function releaseButtonName(link: { url: string; label: string | null }): string | null {
  return link.label ?? storeNameOf(link.url);
}

/** Presses stored for one link (null: recorded before links were kept) and name. */
export interface StoreClickCount {
  url: string | null;
  /** The button's name when it was pressed. */
  store: string;
  count: number;
  /** The latest of these presses. */
  lastAt: Date;
}

export interface StorePresses {
  /** Presses on each of the track's buttons, in button order. */
  links: number[];
  /** Presses on buttons no longer on the page, under the latest name they had. */
  earlier: { store: string; count: number }[];
}

/**
 * Presses per store button. A press is counted by its link, so renaming a
 * button keeps its count and two buttons with the same name stay apart.
 * Presses recorded before the link was kept go by name to the first
 * button that has it now; any others are listed under the name they had.
 * `listenWord` is the name of a button with no name of its own.
 */
export function countStorePresses(
  links: readonly { url: string; label: string | null }[],
  clicks: readonly StoreClickCount[],
  listenWord: string,
): StorePresses {
  const counts = links.map(() => 0);
  const earlier = new Map<string, { store: string; count: number; lastAt: Date }>();
  const names = links.map((link) => releaseButtonName(link) ?? listenWord);
  for (const click of clicks) {
    const index =
      click.url === null
        ? names.indexOf(click.store)
        : links.findIndex((link) => link.url === click.url);
    if (index !== -1) {
      counts[index] = (counts[index] ?? 0) + click.count;
      continue;
    }
    const key = click.url === null ? `name:${click.store}` : `url:${click.url}`;
    const found = earlier.get(key);
    if (!found) {
      earlier.set(key, { store: click.store, count: click.count, lastAt: click.lastAt });
      continue;
    }
    found.count += click.count;
    if (click.lastAt > found.lastAt) {
      found.store = click.store;
      found.lastAt = click.lastAt;
    }
  }
  return {
    links: counts,
    earlier: [...earlier.values()]
      .map(({ store, count }) => ({ store, count }))
      .sort((a, b) => b.count - a.count || a.store.localeCompare(b.store)),
  };
}

/** What an "Out now" page posts when a store button is pressed. */
export const releaseClickSchema = z.strictObject({
  /** The signed session id the page received when it rendered. */
  sid: z.string().max(200),
  /** `document.visibilityState === "visible"` when the press was sent. */
  visible: z.boolean(),
  /** The button's place, from 1. */
  store: z.number().int().min(1).max(MAX_RELEASE_LINKS),
});

export interface ReleaseLinkInput {
  url: string;
  /** Null: the button is named from the address (or "Listen"). */
  label: string | null;
}

export interface ReleaseDayInput {
  releaseDate: string;
  links: ReleaseLinkInput[];
  /**
   * Whether listeners of the track pool may know that it is out. Undefined: the
   * form did not ask, and what the artist said before stays.
   */
  tellListeners?: boolean | undefined;
}

const optionalText = z
  .string()
  .optional()
  .transform((value) => {
    const trimmed = value?.trim() ?? "";
    return trimmed === "" ? undefined : trimmed;
  });

const httpsUrl = z.url({ protocol: /^https$/, hostname: z.regexes.domain });

// Plain text on one line: the label is a button's only content.
const PLAIN_LABEL = /^[^<>\u0000-\u001f\u007f]+$/;

/**
 * Validates the Release day form. Error codes go to the UI, which translates
 * them. Rows left blank are skipped; the rows that are filled keep their
 * order, which is the order of the buttons.
 */
export const releaseDayInputSchema = z
  .looseObject({
    releaseDate: optionalText,
    ...Object.fromEntries(
      RELEASE_DAY_FIELDS.filter((name) => name !== "releaseDate").map((name) => [
        name,
        optionalText,
      ]),
    ),
  })
  .transform((values, ctx): ReleaseDayInput => {
    const read = (name: string) => (values as Record<string, string | undefined>)[name];
    const releaseDate = read("releaseDate");
    if (releaseDate === undefined) {
      ctx.addIssue({ code: "custom", path: ["releaseDate"], message: "required" });
    } else if (!z.iso.date().safeParse(releaseDate).success) {
      ctx.addIssue({ code: "custom", path: ["releaseDate"], message: "invalidDate" });
    }
    const links: ReleaseLinkInput[] = [];
    for (let row = 1; row <= MAX_RELEASE_LINKS; row++) {
      const url = read(`url${row}`);
      const label = read(`label${row}`);
      if (url === undefined) {
        if (label !== undefined) {
          ctx.addIssue({ code: "custom", path: [`url${row}`], message: "required" });
        }
        continue;
      }
      if (url.length > RELEASE_URL_MAX) {
        ctx.addIssue({ code: "custom", path: [`url${row}`], message: "tooLong" });
      } else if (!httpsUrl.safeParse(url).success) {
        ctx.addIssue({ code: "custom", path: [`url${row}`], message: "invalidUrl" });
      } else if (links.some((link) => link.url === url)) {
        // Presses are counted by link: two buttons with one link would share a count.
        ctx.addIssue({ code: "custom", path: [`url${row}`], message: "duplicateLink" });
      }
      if (label !== undefined && label.length > RELEASE_LABEL_MAX) {
        ctx.addIssue({ code: "custom", path: [`label${row}`], message: "tooLong" });
      } else if (label !== undefined && !PLAIN_LABEL.test(label)) {
        ctx.addIssue({ code: "custom", path: [`label${row}`], message: "invalidLabel" });
      }
      links.push({ url, label: label ?? null });
    }
    if (links.length === 0) {
      ctx.addIssue({ code: "custom", path: ["url1"], message: "noLinks" });
    }
    return { releaseDate: releaseDate ?? "", links };
  });

/** The calendar date (YYYY-MM-DD) at `now` in the zone; UTC when the zone is unknown. */
export function localDateIn(now: Date, timeZone: string): string {
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
  } catch {
    return now.toISOString().slice(0, 10);
  }
  const parts = formatter.formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** The date and the minute at `at` in the zone, as spreadsheets read it: `2026-03-09 22:30`. */
export function localMinute(at: Date, timeZone: string): string {
  let time = at.toISOString().slice(11, 16);
  try {
    time = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(at);
  } catch {
    // An unknown zone: UTC, like the date.
  }
  return `${localDateIn(at, timeZone)} ${time}`;
}

/** Whether the release date has begun in the artist's zone (a past date counts as out). */
export function isOutBy(releaseDate: string, timeZone: string, now: Date): boolean {
  return releaseDate <= localDateIn(now, timeZone);
}

/**
 * Whether the scheduled switch should turn this track out now: release day
 * was set ahead, the track is still Scheduled, and its date has begun in the
 * artist's zone. A track scheduled through the details form alone never is.
 */
export function releaseIsDue(
  track: {
    status: TrackStatus;
    releaseDaySetAt: Date | null;
    releasedAt: Date | null;
    releaseDate: string | null;
  },
  timeZone: string,
  now: Date,
): boolean {
  return (
    track.releaseDaySetAt !== null &&
    track.releasedAt === null &&
    track.status === "scheduled" &&
    track.releaseDate !== null &&
    isOutBy(track.releaseDate, timeZone, now)
  );
}

const SAYS_UNRELEASED =
  /\bunreleased\b|\b(?:isn['’]t|not|hasn['’]t been)(?: yet)? (?:released|out)\b/i;

/**
 * Whether a message that has not gone out may still tell people that the track
 * is unreleased, though it is out by now: it says so in words LinkTrack's own
 * texts use, or it was approved before the track came out. The thank-you is
 * written for the release, and a release (EP or album) stays private when one
 * of its tracks comes out.
 */
export function mayStillSayUnreleased(message: {
  releaseThanks: boolean;
  releaseId: string | null;
  trackReleasedAt: Date | null;
  body: string | null;
  /** Null while it is a draft. A later try to send leaves it as it was. */
  approvedAt: Date | null;
}): boolean {
  const { trackReleasedAt, body, approvedAt } = message;
  if (message.releaseThanks || message.releaseId !== null) return false;
  if (trackReleasedAt === null || body === null) return false;
  return SAYS_UNRELEASED.test(body) || (approvedAt !== null && approvedAt < trackReleasedAt);
}

/**
 * Whether a campaign's messages may be approved or delivered now. The
 * "It's out" thank-you tells people the track is out, so it waits while
 * the track is not (after Not out yet, or with the date moved ahead);
 * every other campaign goes as usual.
 */
export function thanksMayGo(campaign: {
  releaseThanks: boolean;
  trackReleasedAt: Date | null;
}): boolean {
  return !campaign.releaseThanks || campaign.trackReleasedAt !== null;
}
