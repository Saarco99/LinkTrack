// Apart from tracks.ts, which checks the track form with Zod: a recipient's
// catalog page shows lengths, and its browser needs no Zod for that.

/** Reads "3:45", "1:02:03" or plain seconds. Returns undefined when it is neither. */
export function parseDuration(value: string): number | undefined {
  const parts = value.trim().split(":");
  if (parts.length > 3 || parts.some((part) => !/^\d{1,4}$/.test(part))) return undefined;
  const numbers = parts.map(Number);
  // Minutes and seconds after the first part must stay under 60.
  if (numbers.slice(1).some((n) => n >= 60)) return undefined;
  return numbers.reduce((total, n) => total * 60 + n, 0);
}

export function formatDuration(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = String(totalSeconds % 60).padStart(2, "0");
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}`
    : `${minutes}:${seconds}`;
}

/** The artist's own number, or else what the uploaded file says. */
export function trackLengthSeconds(
  durationSeconds: number | null,
  fileDurationMs: number | null,
): number | null {
  if (durationSeconds !== null) return durationSeconds;
  return fileDurationMs === null ? null : Math.round(fileDurationMs / 1000);
}
