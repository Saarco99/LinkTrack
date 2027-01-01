import { HEARD_SLOT_MS, LENGTH_TOLERANCE_RATIO, MAX_HEARD_PASSES, type HeardRun } from "./heard";

/**
 * Below this many listeners the map is not drawn: with one or two people it
 * shows their habits, not the track's best part.
 */
export const HEAT_MAP_MIN_LISTENERS = 3;

/** The map has at most this many parts; each part is at least a second long. */
export const HEAT_MAP_MAX_BINS = 120;
const MIN_BIN_MS = 1000;

/** One listening session's heard map, with who it belongs to. */
export interface HeardSession {
  /** The same key for every session of one person (their contact, or their link). */
  personKey: string;
  runs: readonly HeardRun[];
  /** The length of the sound it heard; missing on visits from before that was kept. */
  lengthMs?: number | null;
}

export interface HeatMapBin {
  startMs: number;
  endMs: number;
  /** People who heard this part. */
  listeners: number;
  /** People who heard this part more than once, in one visit or across visits. */
  replayers: number;
}

export type HeatMap =
  | { kind: "no_length" }
  | { kind: "not_enough"; listeners: number; needed: number; leftOut: number }
  | {
      kind: "ready";
      durationMs: number;
      /** People who heard at least one part. */
      listeners: number;
      /** Visits left out because they heard a version of another length. */
      leftOut: number;
      maxListeners: number;
      bins: HeatMapBin[];
      /** The first stretch replayed by the most people, or null when nobody replayed. */
      mostReplayed: { startMs: number; endMs: number; replayers: number } | null;
    };

/** Part length: a whole number of slots, at least a second, few enough parts. */
export function partLength(durationMs: number): number {
  const perBin = Math.ceil(durationMs / HEAT_MAP_MAX_BINS / HEARD_SLOT_MS) * HEARD_SLOT_MS;
  return Math.max(MIN_BIN_MS, perBin);
}

/** Pass counts per slot for one person, all their sessions added up. */
function slotPasses(runsList: readonly (readonly HeardRun[])[], slots: number, durationMs: number) {
  const passes = new Uint8Array(slots);
  for (const runs of runsList) {
    for (const [start, end, count] of runs) {
      // A slot is covered when the run contains its middle, so two runs that
      // meet inside a slot (a listen split between beacons) cover it once.
      const first = Math.max(0, Math.ceil(start / HEARD_SLOT_MS - 0.5));
      const last = Math.min(slots, Math.ceil(Math.min(end, durationMs) / HEARD_SLOT_MS - 0.5));
      for (let slot = first; slot < last; slot += 1) {
        passes[slot] = Math.min(MAX_HEARD_PASSES, (passes[slot] ?? 0) + count);
      }
    }
  }
  return passes;
}

/**
 * For each part of a sound: whether one person heard it, and heard it again.
 * They did when audio played through at least half of it; a few stray slots are
 * not a listen.
 */
export function partsHeard(
  runsList: readonly (readonly HeardRun[])[],
  durationMs: number,
): { heard: boolean[]; again: boolean[] } {
  const slots = Math.ceil(durationMs / HEARD_SLOT_MS);
  const slotsPerPart = partLength(durationMs) / HEARD_SLOT_MS;
  const passes = slotPasses(runsList, slots, durationMs);
  const half = (atLeast: number) =>
    Array.from({ length: Math.ceil(slots / slotsPerPart) }, (_, index) => {
      const part = passes.subarray(index * slotsPerPart, (index + 1) * slotsPerPart);
      return part.filter((count) => count >= atLeast).length >= part.length / 2;
    });
  return { heard: half(1), again: half(2) };
}

/** Players and copies of one file differ by less than this and the ratio together. */
const LENGTH_SLACK_MS = 1000;

/**
 * Whether a visit heard clearly other music than the uploaded file: another
 * edit behind the track's link, or a file that was replaced since. A visit
 * without a length can only tell by what it heard past the file's end.
 */
export function heardAnotherVersion(
  { runs, lengthMs }: Pick<HeardSession, "runs" | "lengthMs">,
  fileLengthMs: number,
): boolean {
  const slack = fileLengthMs * LENGTH_TOLERANCE_RATIO + LENGTH_SLACK_MS;
  if (lengthMs != null) return Math.abs(lengthMs - fileLengthMs) > slack;
  return runs.some(([, end]) => end > fileLengthMs + slack);
}

/**
 * Adds up heard maps into the listening heat map: for each part of the track,
 * how many people heard it and how many heard it again. Only maps the server
 * accepted (planHeard) come here, so seeks, clicks, bots and the artist's own
 * visits are already left out.
 *
 * With an uploaded file the map is drawn on that file's waveform, so visits
 * that heard another version are left out and counted. A length the artist
 * typed is too rough for that.
 */
export function buildHeatMap(input: {
  durationMs: number | null;
  /** The uploaded file's measured length; null or missing without one. */
  fileLengthMs?: number | null;
  sessions: readonly HeardSession[];
}): HeatMap {
  const { durationMs } = input;
  if (durationMs === null || durationMs <= 0) return { kind: "no_length" };
  const fileLengthMs = input.fileLengthMs ?? null;
  const sessions =
    fileLengthMs === null
      ? input.sessions
      : input.sessions.filter((session) => !heardAnotherVersion(session, fileLengthMs));
  const leftOut = input.sessions.length - sessions.length;

  const binMs = partLength(durationMs);
  const binCount = Math.ceil(durationMs / binMs);
  const bins: HeatMapBin[] = Array.from({ length: binCount }, (_, index) => ({
    startMs: index * binMs,
    endMs: Math.min(durationMs, (index + 1) * binMs),
    listeners: 0,
    replayers: 0,
  }));

  const byPerson = new Map<string, HeardRun[][]>();
  for (const session of sessions) {
    const list = byPerson.get(session.personKey) ?? [];
    list.push([...session.runs]);
    byPerson.set(session.personKey, list);
  }

  let listeners = 0;
  for (const runsList of byPerson.values()) {
    const { heard, again } = partsHeard(runsList, durationMs);
    bins.forEach((bin, index) => {
      if (heard[index]) bin.listeners += 1;
      if (again[index]) bin.replayers += 1;
    });
    if (heard.includes(true)) listeners += 1;
  }

  if (listeners < HEAT_MAP_MIN_LISTENERS) {
    return { kind: "not_enough", listeners, needed: HEAT_MAP_MIN_LISTENERS, leftOut };
  }
  return {
    kind: "ready",
    durationMs,
    listeners,
    leftOut,
    maxListeners: Math.max(...bins.map((bin) => bin.listeners)),
    bins,
    mostReplayed: mostReplayedStretch(bins),
  };
}

function mostReplayedStretch(bins: readonly HeatMapBin[]) {
  const most = Math.max(0, ...bins.map((bin) => bin.replayers));
  if (most === 0) return null;
  const first = bins.findIndex((bin) => bin.replayers === most);
  let last = first;
  while (bins[last + 1]?.replayers === most) last += 1;
  return {
    startMs: bins[first]?.startMs ?? 0,
    endMs: bins[last]?.endMs ?? 0,
    replayers: most,
  };
}
