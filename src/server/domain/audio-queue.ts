export interface PlayerQueueTrack {
  id: string;
  href: string;
  src: string;
  title: string;
  artworkUrl: string | null;
  peaks: readonly number[] | null;
  durationMs: number | null;
}

/** The next item in a queue, or null when the current item is last or invalid. */
export function nextQueueIndex(currentIndex: number, length: number): number | null {
  if (!Number.isInteger(currentIndex) || !Number.isInteger(length)) return null;
  return currentIndex >= 0 && currentIndex < length - 1 ? currentIndex + 1 : null;
}

/** The previous item in a queue, or null when the current item is first or invalid. */
export function previousQueueIndex(currentIndex: number, length: number): number | null {
  if (!Number.isInteger(currentIndex) || !Number.isInteger(length)) return null;
  return currentIndex > 0 && currentIndex < length ? currentIndex - 1 : null;
}
