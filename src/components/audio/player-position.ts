/**
 * The smallest move worth drawing. A waveform is a few hundred dots wide, so
 * a track of a minute moves it by less than one dot in this time, and drawing
 * every frame instead costs a phone six times the work.
 */
const MIN_STEP_MS = 100;

/** The place to show while a track plays: the old one until it moved far enough. */
export const playedTo = (shownMs: number, positionMs: number): number =>
  Math.abs(positionMs - shownMs) < MIN_STEP_MS ? shownMs : positionMs;

/**
 * Where the app's player is. Apart from the rest of its state, because it
 * changes many times a second: only what shows the playing track listens, and
 * the other players on a long page of tracks are left alone.
 */
export interface PlayerPosition {
  get(): number;
  /** A jump, a pause or a new track: always shown exactly. */
  set(positionMs: number): void;
  /** Playing on. */
  advance(positionMs: number): void;
  subscribe(listener: () => void): () => void;
}

export function createPlayerPosition(): PlayerPosition {
  let current = 0;
  const listeners = new Set<() => void>();
  const set = (positionMs: number) => {
    if (positionMs === current) return;
    current = positionMs;
    for (const listener of listeners) listener();
  };
  return {
    get: () => current,
    set,
    advance: (positionMs) => set(playedTo(current, positionMs)),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
