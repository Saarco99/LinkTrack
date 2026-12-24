/*
 * Which page parts are loading, and since when. The purple bars start the
 * clock and the logo follows it, so both move as one (string-pull.ts).
 */

/**
 * How long a part loads before anything moves. React keeps a placeholder for
 * 300 ms once it is on screen, also when the answer is there at once, so
 * anything shorter would move the logo on every page. The first delay in
 * loading-bars.tsx is the same.
 */
export const MOVES_AFTER_MS = 450;

type Bars = Pick<HTMLElement, "isConnected">;

const parts = new Map<Bars, number>();
const listeners = new Set<() => void>();

/**
 * Says that a part shows its bars since `since`, in the time of
 * `performance.now()`. It counts until the bars are gone from the page.
 */
export function startLoading(bars: Bars, since: number): void {
  if (parts.has(bars)) return;
  parts.set(bars, since);
  for (const listener of listeners) listener();
}

export function stopLoading(bars: Bars): void {
  parts.delete(bars);
}

/** When the part that has loaded longest began, or null when nothing loads. */
export function loadingSince(): number | null {
  // Bars that came with the HTML are taken away without telling anyone.
  for (const bars of parts.keys()) if (!bars.isConnected) parts.delete(bars);
  return parts.size === 0 ? null : Math.min(...parts.values());
}

export function onLoadingStart(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Starts the clock from the bars' own movement. Bars that stand still start nothing. */
export function followBars(bars: HTMLElement): void {
  const movement = bars.firstElementChild?.getAnimations()[0];
  if (!movement) return;
  const { startTime } = movement;
  startLoading(bars, typeof startTime === "number" ? startTime : performance.now());
}

/**
 * Follows the bars that are on the page already. While the server is still
 * sending a part, React does not run the code of its placeholder.
 */
export function followBarsOnPage(): void {
  for (const bars of document.querySelectorAll<HTMLElement>("[data-loading-bars]"))
    followBars(bars);
}

/** How far into a round the logo may still join in: until then it has hardly moved. */
const JOIN_UNTIL = 0.15;

/**
 * When the logo's next round starts, so that it moves with the bars: the round
 * under way when that has only just begun, otherwise the one after it.
 */
export function nextRoundStart(since: number, now: number, roundMs: number): number {
  const first = since + MOVES_AFTER_MS;
  if (now <= first) return first;
  const into = (now - first) % roundMs;
  return into <= roundMs * JOIN_UNTIL ? now - into : now - into + roundMs;
}
