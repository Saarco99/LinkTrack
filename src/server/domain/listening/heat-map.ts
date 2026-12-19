import { HEARD_SLOT_MS, MAX_HEARD_PASSES, type HeardRun } from "./heard";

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
  | { kind: "not_enough"; listeners: number; needed: number }
  | {
      kind: "ready";
      durationMs: number;
      /** People who heard at least one part. */
      listeners: number;
      maxListeners: number;
      bins: HeatMapBin[];
      /** The first stretch replayed by the most people, or null when nobody replayed. */
      mostReplayed: { startMs: number; endMs: number; replayers: number } | null;
    };

/** Part length: a whole number of slots, at least a second, few enough parts. */
function binLength(durationMs: number): number {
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
 * Adds up heard maps into the listening heat map: for each part of the track,
 * how many people heard it and how many heard it again. A person hears a
 * part when audio played through at least half of it; a few stray slots are
 * not a listen. Only maps the server accepted (planHeard) come here, so seeks,
 * clicks, bots and the artist's own visits are already left out.
 */
export function buildHeatMap(input: {
  durationMs: number | null;
  sessions: readonly HeardSession[];
}): HeatMap {
  const { durationMs } = input;
  if (durationMs === null || durationMs <= 0) return { kind: "no_length" };

  const binMs = binLength(durationMs);
  const binCount = Math.ceil(durationMs / binMs);
  const slots = Math.ceil(durationMs / HEARD_SLOT_MS);
  const slotsPerBin = binMs / HEARD_SLOT_MS;
  const bins: HeatMapBin[] = Array.from({ length: binCount }, (_, index) => ({
    startMs: index * binMs,
    endMs: Math.min(durationMs, (index + 1) * binMs),
    listeners: 0,
    replayers: 0,
  }));

  const byPerson = new Map<string, HeardRun[][]>();
  for (const session of input.sessions) {
    const list = byPerson.get(session.personKey) ?? [];
    list.push([...session.runs]);
    byPerson.set(session.personKey, list);
  }

  let listeners = 0;
  for (const runsList of byPerson.values()) {
    const passes = slotPasses(runsList, slots, durationMs);
    let heardAny = false;
    bins.forEach((bin, index) => {
      const from = index * slotsPerBin;
      const to = Math.min(slots, from + slotsPerBin);
      let heard = 0;
      let again = 0;
      for (let slot = from; slot < to; slot += 1) {
        const count = passes[slot] ?? 0;
        if (count >= 1) heard += 1;
        if (count >= 2) again += 1;
      }
      const half = (to - from) / 2;
      if (heard >= half) {
        bin.listeners += 1;
        heardAny = true;
      }
      if (again >= half) bin.replayers += 1;
    });
    if (heardAny) listeners += 1;
  }

  if (listeners < HEAT_MAP_MIN_LISTENERS) {
    return { kind: "not_enough", listeners, needed: HEAT_MAP_MIN_LISTENERS };
  }
  return {
    kind: "ready",
    durationMs,
    listeners,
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
