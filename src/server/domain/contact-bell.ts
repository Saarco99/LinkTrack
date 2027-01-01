import type { NoticePath } from "@/lib/notice-paths";

/*
 * The bell on a contact, "Tell me when they listen": a notification of its own
 * when that person first opens the page of a track or release, and when they
 * first play it (#395). What was told is not kept anywhere. It follows from the
 * times themselves: each first time there is once, and lies in one window only.
 */

/** What one person did with one track or release, on one of their links or in the catalog. */
export interface BellRow {
  person: string;
  name: string;
  /** When the bell was turned on. What came before it is not told. */
  since: Date;
  subject: string;
  of: "track" | "release";
  title: string;
  openedAt: Date | null;
  /** More than 5 seconds heard, as everywhere else. */
  playedAt: Date | null;
  path: NoticePath;
}

export interface BellNews {
  person: string;
  name: string;
  subject: string;
  of: "track" | "release";
  title: string;
  /** Opened is never listened: both are said as what they are. */
  what: "opened" | "played";
  at: Date;
  path: NoticePath;
}

/** A person and a track or release, in one word. */
export const pairOf = ({ person, subject }: { person: string; subject: string }) =>
  `${person}:${subject}`;

/** The first time of each, when the bell was on by then. */
export function bellNewsOf(rows: readonly BellRow[]): BellNews[] {
  const first = new Map<string, { since: Date; news: BellNews }>();
  for (const { since, openedAt, playedAt, ...row } of rows) {
    for (const [what, at] of [
      ["opened", openedAt],
      ["played", playedAt],
    ] as const) {
      if (at === null) continue;
      const key = `${what}:${pairOf(row)}`;
      const known = first.get(key);
      if (!known || at < known.news.at) first.set(key, { since, news: { ...row, what, at } });
    }
  }
  return [...first.values()]
    .filter(({ since, news }) => news.at > since)
    .map(({ news }) => news)
    .sort((a, b) => a.at.getTime() - b.at.getTime());
}

/**
 * What is new after the one moment and up to the other. Who opened the page and
 * played within it gets one notification and not two at once.
 */
export function bellsWithin(
  news: readonly BellNews[],
  { after, until }: { after: Date; until: Date },
): BellNews[] {
  const fresh = news.filter(({ at }) => at > after && at <= until);
  const played = new Set(fresh.filter(({ what }) => what === "played").map(pairOf));
  return fresh.filter((one) => one.what === "played" || !played.has(pairOf(one)));
}
