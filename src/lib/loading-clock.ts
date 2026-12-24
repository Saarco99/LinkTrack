/*
 * Which page parts are loading, and since when. The purple bars start the
 * clock and the logo follows it, so both move as one (string-pull.ts).
 */
const parts = new Map<symbol, number>();
const listeners = new Set<() => void>();

/** Says a part began loading at `since`, in the time of `performance.now()`. Call the answer when it is there. */
export function startLoading(since: number): () => void {
  const part = Symbol();
  parts.set(part, since);
  for (const listener of listeners) listener();
  return () => {
    parts.delete(part);
  };
}

/** When the part that has loaded longest began, or null when nothing loads. */
export function loadingSince(): number | null {
  return parts.size === 0 ? null : Math.min(...parts.values());
}

export function onLoadingStart(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** How far into a round the logo may still join in: until then it has hardly moved. */
const JOIN_UNTIL = 0.15;

/**
 * When the logo's next round starts, so that it moves with the bars: the round
 * under way when that has only just begun, otherwise the one after it.
 */
export function nextRoundStart(since: number, now: number, roundMs: number): number {
  const into = (((now - since) % roundMs) + roundMs) % roundMs;
  return into <= roundMs * JOIN_UNTIL ? now - into : now - into + roundMs;
}
