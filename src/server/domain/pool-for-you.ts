import type { Genre } from "./genres";

/*
 * The order of "For you" in the pool (#333). Pure: the same input gives the
 * same order. No plan, no artist name and no role of the listener is in the
 * input, so none of them can change a place.
 */

/** How far somebody got with a track. The furthest one counts, nothing adds up. */
export const FEED_STEPS = [
  "swiped",
  "played",
  "heardClip",
  "wentOn",
  "heardMost",
  "pressed",
] as const;
export type FeedStep = (typeof FEED_STEPS)[number];

/** A track counts as shown once it played for this long. Past it, somebody only looks for another. */
export const SHOWN_FROM_MS = 1000;
/** Nearly all of the short: its last seconds repeat the first. */
export const HEARD_CLIP_MS = 40_000;
/** What was longer ago says nothing about today, and what was only swiped past is deleted then. */
export const FEED_MEMORY_DAYS = 30;

/** From 0 for "swiped away within 5 seconds" to 1 for a press, in equal parts. */
export const stepValue = (step: FeedStep): number =>
  FEED_STEPS.indexOf(step) / (FEED_STEPS.length - 1);

/** How a track's genres fit the ones in the listener's profile, the best one last. */
export const FITS = ["other", "partly", "main"] as const;
export type Fit = (typeof FITS)[number];
/** How far listeners usually get. */
export type Usual = Readonly<Record<Fit, number>>;
/** The first guess. What people really do takes its place, see `feedTotals`. */
export const FIRST_USUAL: Usual = { main: 0.45, partly: 0.3, other: 0.15 };
/** So many listeners who heard a track weigh as much as the first guess. */
const FIRST_USUAL_WEIGHT = 50;

/** So many tracks of a genre weigh as much as the genres in the profile. */
const TASTE_WEIGHT = 8;
/** So many usual listeners are added to the real ones of a track. */
const QUALITY_WEIGHT = 10;
/** The most that chance moves a track up or down on one day. */
const DAILY_CHANGE = 0.05;
/** So many listeners are promised to every track, on the 5th of every 10 places. */
export const FIRST_LISTENERS = 5;
const PLACES = 10;
const FIRST_LISTENERS_PLACE = 5;

export interface FeedCandidate {
  entryId: string;
  /** Only to keep one artist's tracks apart. */
  workspaceId: string;
  /** The main one first. */
  genres: readonly Genre[];
  msLeft: number;
  /** The listeners who count and had it on the screen. */
  shown: number;
  /** By how much they together did more, or less, than is usual. */
  surplus: number;
}

/** One track this listener had on the screen lately. It may have left the pool. */
export interface OwnStep {
  mainGenre: Genre;
  step: FeedStep;
}

/** An empty list of genres says nothing for or against a track. */
export function fitOf(picked: readonly Genre[], genres: readonly Genre[]): Fit {
  if (picked.length === 0) return "partly";
  if (genres[0] !== undefined && picked.includes(genres[0])) return "main";
  return genres.some((genre) => picked.includes(genre)) ? "partly" : "other";
}

/** How many listeners with this fit had a track on the screen, and their values of `stepValue`. */
export interface HeardBy {
  entryId: string;
  fit: Fit;
  listeners: number;
  values: number;
}
export interface FeedTotals {
  usual: Usual;
  tracks: ReadonlyMap<string, { shown: number; surplus: number }>;
}

/** The same as plain JSON. */
export interface StoredFeedTotals {
  usual: Usual;
  tracks: [entryId: string, { shown: number; surplus: number }][];
}
export const storedTotals = ({ usual, tracks }: FeedTotals): StoredFeedTotals => ({
  usual,
  tracks: [...tracks],
});
export const totalsFrom = ({ usual, tracks }: StoredFeedTotals): FeedTotals => ({
  usual,
  tracks: new Map(tracks),
});

/** What is usual in this pool, and how much more or less each track got. */
export function feedTotals(heard: readonly HeardBy[]): FeedTotals {
  const usualOf = (fit: Fit) => {
    const rows = heard.filter((row) => row.fit === fit);
    const sum = (of: "listeners" | "values") => rows.reduce((total, row) => total + row[of], 0);
    return (
      (sum("values") + FIRST_USUAL_WEIGHT * FIRST_USUAL[fit]) /
      (sum("listeners") + FIRST_USUAL_WEIGHT)
    );
  };
  const usual = { main: usualOf("main"), partly: usualOf("partly"), other: usualOf("other") };
  const tracks = new Map<string, { shown: number; surplus: number }>();
  for (const { entryId, fit, listeners, values } of heard) {
    const { shown, surplus } = tracks.get(entryId) ?? { shown: 0, surplus: 0 };
    tracks.set(entryId, {
      shown: shown + listeners,
      surplus: surplus + values - listeners * usual[fit],
    });
  }
  return { usual, tracks };
}

/** A fixed number from -1 to 1 for a text (FNV-1a, then mixed). */
function chance(text: string): number {
  let hash = 2166136261;
  for (let at = 0; at < text.length; at += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(at), 16777619);
  }
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return ((hash ^ (hash >>> 16)) >>> 0) / 2147483648 - 1;
}

interface Scored {
  track: FeedCandidate;
  score: number;
}
const better = (a: Scored, b: Scored) =>
  b.score - a.score || (a.track.entryId < b.track.entryId ? -1 : 1);

export function orderForYou(input: {
  /** What can be heard now, without the listener's own tracks and without "Not for me". */
  tracks: readonly FeedCandidate[];
  picked: readonly Genre[];
  usual: Usual;
  /** Empty when the listener switched learning off; `known` still says what was shown. */
  own: readonly OwnStep[];
  /** The tracks they had on the screen already. */
  known: ReadonlyMap<string, { daysAgo: number; step: FeedStep }>;
  /** The listener and the day, so that tomorrow is a little different. */
  seed: string;
}): string[] {
  const learned = new Map<Genre, { sum: number; count: number }>();
  for (const { mainGenre, step } of input.own) {
    const { sum, count } = learned.get(mainGenre) ?? { sum: 0, count: 0 };
    learned.set(mainGenre, { sum: sum + stepValue(step), count: count + 1 });
  }
  const scored = input.tracks
    .map((track): Scored => {
      const [main] = track.genres;
      const { sum, count } = (main && learned.get(main)) ?? { sum: 0, count: 0 };
      const usual = input.usual[fitOf(input.picked, track.genres)];
      const taste = (sum + TASTE_WEIGHT * usual) / (count + TASTE_WEIGHT);
      const quality = track.surplus / (track.shown + QUALITY_WEIGHT);
      const daily = DAILY_CHANGE * chance(`${input.seed} ${track.entryId}`);
      return { track, score: taste + quality + daily };
    })
    .sort(better);

  const fresh = new Set(scored.filter(({ track }) => !input.known.has(track.entryId)));
  /** The track with the least time for each listener it still needs is the most urgent. */
  const timeEach = ({ track }: Scored) => track.msLeft / (FIRST_LISTENERS - track.shown);
  const promised = new Set(
    [...fresh]
      .filter(({ track }) => track.shown < FIRST_LISTENERS)
      .sort((a, b) => timeEach(a) - timeEach(b) || better(a, b)),
  );

  const places: string[] = [];
  let before: string | null = null;
  /** The first one by another artist than the one before. */
  const next = (list: ReadonlySet<Scored>): Scored | undefined => {
    for (const one of list) if (one.track.workspaceId !== before) return one;
    return undefined;
  };
  while (fresh.size > 0) {
    const kept = places.length % PLACES === FIRST_LISTENERS_PLACE - 1 ? next(promised) : undefined;
    const one = kept ?? next(fresh) ?? fresh.values().next().value;
    if (one === undefined) break;
    fresh.delete(one);
    promised.delete(one);
    before = one.track.workspaceId;
    places.push(one.track.entryId);
  }

  // Heard already: what waited longest comes first, then what they stayed with most.
  const again = scored.flatMap((one) => {
    const was = input.known.get(one.track.entryId);
    return was ? [{ one, was }] : [];
  });
  again.sort(
    (a, b) =>
      b.was.daysAgo - a.was.daysAgo ||
      stepValue(b.was.step) - stepValue(a.was.step) ||
      better(a.one, b.one),
  );
  return [...places, ...again.map(({ one }) => one.track.entryId)];
}

/**
 * The same order, with no artist twice in a row while there is another one: a
 * track that would be the second waits for the next free place.
 */
export function apart<Track extends { workspaceId: string }>(tracks: readonly Track[]): Track[] {
  const left = [...tracks];
  const places: Track[] = [];
  while (left.length > 0) {
    const before = places.at(-1)?.workspaceId;
    const other = left.findIndex((track) => track.workspaceId !== before);
    places.push(...left.splice(Math.max(0, other), 1));
  }
  return places;
}
