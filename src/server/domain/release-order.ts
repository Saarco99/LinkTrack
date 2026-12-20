/*
 * The track list of a release (an EP or album). Free of imports, so the
 * release editor can use it in the browser.
 */

/** A release holds this many tracks (maintainer decision, 2026-12-19). */
export const releaseTrackBounds = { min: 2, max: 20 } as const;

/** Moves one item to another place; places outside the list change nothing. */
export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const moved = [...items];
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) {
    return moved;
  }
  moved.splice(to, 0, ...moved.splice(from, 1));
  return moved;
}
