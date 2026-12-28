import { writeCsv } from "./csv";
import type { WillPlay } from "./listening/feedback";
import { heardCell } from "./listening/heard";

/** What one person did with one catalog track. */
export interface CatalogPersonTrack {
  contactId: string;
  name: string;
  trackId: string;
  trackName: string;
  plays: number;
  maxDepthPercent: number;
  downloads: number;
  willPlay: WillPlay | null;
}

export interface CatalogTrackTotal {
  trackId: string;
  trackName: string;
  /** People who played it at least once. */
  listeners: number;
  plays: number;
  /**
   * How much its listeners heard, on average over those where that is known;
   * 0 when it is known for none of them, null when nobody played it.
   */
  averageDepthPercent: number | null;
  downloads: number;
  answers: Record<WillPlay, number>;
}

/** Per track, in the order the rows come: each person counts once for a track. */
export function catalogTrackTotals(rows: readonly CatalogPersonTrack[]): CatalogTrackTotal[] {
  const totals = new Map<
    string,
    CatalogTrackTotal & { people: Set<string>; listenerDepths: Map<string, number> }
  >();
  for (const row of rows) {
    let total = totals.get(row.trackId);
    if (!total) {
      total = {
        trackId: row.trackId,
        trackName: row.trackName,
        listeners: 0,
        plays: 0,
        averageDepthPercent: null,
        downloads: 0,
        answers: { yes: 0, maybe: 0, no: 0 },
        people: new Set(),
        listenerDepths: new Map(),
      };
      totals.set(row.trackId, total);
    }
    if (total.people.has(row.contactId)) continue;
    total.people.add(row.contactId);
    total.plays += row.plays;
    total.downloads += row.downloads;
    if (row.willPlay) total.answers[row.willPlay] += 1;
    if (row.plays > 0) total.listenerDepths.set(row.contactId, row.maxDepthPercent);
  }
  return [...totals.values()].map(
    ({ trackId, trackName, plays, downloads, answers, listenerDepths }) => {
      const depths = [...listenerDepths.values()];
      const known = depths.filter((depth) => depth > 0);
      return {
        trackId,
        trackName,
        plays,
        downloads,
        answers,
        listeners: depths.length,
        averageDepthPercent:
          depths.length === 0
            ? null
            : Math.round(known.reduce((sum, depth) => sum + depth, 0) / Math.max(1, known.length)),
      };
    },
  );
}

/**
 * One row per person and track, through the spreadsheet-safe writer. The
 * headers and answers come translated from the caller.
 */
export function catalogCsv(
  rows: readonly CatalogPersonTrack[],
  words: { headers: readonly string[]; willPlay: (answer: WillPlay) => string },
): string {
  return writeCsv(
    words.headers,
    rows.map((row) => {
      const heard = heardCell(row.plays, row.maxDepthPercent);
      return [
        row.name,
        row.trackName,
        String(row.plays),
        heard && `${heard}%`,
        String(row.downloads),
        row.willPlay ? words.willPlay(row.willPlay) : "",
      ];
    }),
  );
}
