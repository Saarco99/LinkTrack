/*
 * What the pool tells somebody about, in the inbox and by email (ADR-0008
 * section 5). A new kind also needs its words (pool.news in the messages) and
 * a value in the database's list.
 */

export const POOL_NEWS_KINDS = [
  "liked_ends",
  "top_ten",
  "listeners",
  "time_over",
  "download_allowed",
  "out_now",
] as const;
export type PoolNewsKind = (typeof POOL_NEWS_KINDS)[number];

/** Kinds for a listener. They go when the listener side does; the others are the artist's. */
export const LISTENER_NEWS = [
  "liked_ends",
  "download_allowed",
  "out_now",
] as const satisfies readonly PoolNewsKind[];
export const isForListener = (kind: PoolNewsKind): kind is (typeof LISTENER_NEWS)[number] =>
  LISTENER_NEWS.some((one) => one === kind);

export const LISTENER_STEPS = [10, 25, 50, 100, 250, 500, 1000] as const;
/** "Leaves within a day". */
export const LEAVES_SOON_HOURS = 24;
/** The end of a stay is news for this long: a worker that stood still tells nobody about old ones. */
export const OVER_IS_NEWS_HOURS = 48;
/**
 * "It is out now" goes out within this time after the release day, or after the
 * artist's yes when that came later. Long enough for a report to be decided
 * first; a pool that was off for months tells nobody about old releases.
 */
export const OUT_IS_NEWS_DAYS = 14;
export const NEWS_DAYS = 60;

export interface ArtistNews {
  kind: Exclude<PoolNewsKind, (typeof LISTENER_NEWS)[number]>;
  /** How many listeners, for that kind. */
  number: number | null;
}

/** One stay of a track, as the hourly job finds it. */
export interface StayFacts {
  /** Its time ran out. Not when somebody took it out before. */
  over: boolean;
  inTopTen: boolean;
  listeners: number;
  /** What the artist was told about this stay before. */
  told: readonly ArtistNews[];
}

/** What the artist is told now. Several steps of listeners at once are one piece of news. */
export function artistNewsDue({ over, inTopTen, listeners, told }: StayFacts): ArtistNews[] {
  const knows = (kind: ArtistNews["kind"]) => told.some((one) => one.kind === kind);
  const step = LISTENER_STEPS.findLast((number) => listeners >= number) ?? 0;
  const toldStep = Math.max(0, ...told.map((one) => one.number ?? 0));
  const due: ArtistNews[] = [];
  if (inTopTen && !knows("top_ten")) due.push({ kind: "top_ten", number: null });
  if (step > toldStep) due.push({ kind: "listeners", number: step });
  if (over && !knows("time_over")) due.push({ kind: "time_over", number: null });
  return due;
}

const HOUR_MS = 60 * 60 * 1000;

/**
 * How many messages the daily email names; 0 for no email. It waits an hour, so
 * that nobody gets one in the middle of a talk, and never comes back with
 * messages it named before and nothing new.
 */
export function messagesToEmail(input: {
  /** When each unread message was written. */
  waiting: readonly Date[];
  emailedAt: Date | null;
  now: Date;
}): number {
  const { waiting, emailedAt, now } = input;
  if (emailedAt && now.getTime() - emailedAt.getTime() < 24 * HOUR_MS) return 0;
  const isReason = (at: Date) =>
    now.getTime() - at.getTime() >= HOUR_MS && (emailedAt === null || at > emailedAt);
  return waiting.some(isReason) ? waiting.length : 0;
}
