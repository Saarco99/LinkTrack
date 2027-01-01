import type { Genre } from "./genres";

/*
 * The Top 10 of the pool (ADR-0007 section 7): points per listener, never per
 * play. A plan is no part of it. "How the Top 10 works" (pool.chart in the
 * messages) says the same in plain words.
 */

/**
 * Whether anybody sees the Top 10. Off since 2027-01-01 (#397): with few tracks
 * and few listeners it says little. The worker goes on adding up the points, so
 * `true` brings all of it back: the order in the feed, the places on the
 * artist's page and in their numbers, and the notices. ADR-0007 section 7 says
 * what else to look at then.
 */
export const CHART_IS_SHOWN: boolean = false;

export const CHART_SIZE = 10;
/** Today and the days before it, in UTC. */
export const CHART_DAYS = 7;
export const CHART_LISTENERS_NEEDED = 5;

/** One listener who played one track in these days. */
export interface CountedListener {
  entryId: string;
  /** HEARD_MOST_PERCENT or more on one day. */
  heardMost: boolean;
  /** A like, "I'd play it", or both. */
  pressed: boolean;
}

export const pointsOf = ({ heardMost, pressed }: Omit<CountedListener, "entryId">): number =>
  1 + (heardMost ? 1 : 0) + (pressed ? 2 : 0);

/** The points of every track with enough listeners. */
export function chartPoints(
  listeners: readonly CountedListener[],
): { entryId: string; points: number }[] {
  const tracks = new Map<string, { points: number; listeners: number }>();
  for (const listener of listeners) {
    const track = tracks.get(listener.entryId) ?? { points: 0, listeners: 0 };
    track.points += pointsOf(listener);
    track.listeners += 1;
    tracks.set(listener.entryId, track);
  }
  return [...tracks].flatMap(([entryId, track]) =>
    track.listeners >= CHART_LISTENERS_NEEDED ? [{ entryId, points: track.points }] : [],
  );
}

export interface ChartPlace {
  /** Null: among all genres. */
  genre: Genre | null;
  place: number;
}

/** Where one track stands: in the Top 10 of all genres, and of each of its own. */
export function chartPlaces(
  /** Every track with points that can be heard now, the first one first. */
  chart: readonly { entryId: string; genres: readonly Genre[] }[],
  entryId: string,
): ChartPlace[] {
  const own = chart.find((track) => track.entryId === entryId);
  if (!own) return [];
  return [null, ...own.genres].flatMap((genre) => {
    const list = genre === null ? chart : chart.filter((track) => track.genres.includes(genre));
    const place = list.indexOf(own) + 1;
    return place <= CHART_SIZE ? [{ genre, place }] : [];
  });
}
