/*
 * What a recipient may do on an open listening link: stream, and download.
 * The link itself being open (token, expiry, revocation) is decided first, in
 * `links.ts`; these rules only apply to an open link.
 */

/** The play limits an artist can pick, smallest first. Null means no limit. */
export const PLAY_LIMIT_CHOICES = [1, 2, 3, 5, 10] as const;
export const playLimitBounds = { min: 1, max: 100 } as const;

/** A play limit as typed in a form: blank is no limit. Null when invalid. */
export function parsePlayLimit(value: string | undefined): { value: number | null } | null {
  if (value === undefined || value.trim() === "") return { value: null };
  if (!/^\d{1,3}$/.test(value.trim())) return null;
  const limit = Number(value);
  return limit >= playLimitBounds.min && limit <= playLimitBounds.max ? { value: limit } : null;
}

/**
 * Every listening visit that started playback counts as one play, so a link
 * with a limit of 3 allows three visits with a play.
 */
export function playLimitReached(link: { playLimit: number | null; plays: number }): boolean {
  return link.playLimit !== null && link.plays >= link.playLimit;
}

/**
 * Whether the audio may still be served. A visit that already started its
 * play keeps going (seeking asks for more bytes), even once that play reached
 * the limit; a new visit may not start one.
 */
export function mayStream(link: {
  playLimit: number | null;
  plays: number;
  visitAlreadyPlaying: boolean;
}): boolean {
  return !playLimitReached(link) || link.visitAlreadyPlaying;
}

/** Feedback that unlocks a download when the campaign asks for it first. */
export function feedbackUnlocksDownload(
  feedback: { rating: number | null; comment: string | null } | null,
): boolean {
  return feedback !== null && feedback.rating !== null && (feedback.comment ?? "").trim() !== "";
}

/**
 * - `off`: the link does not allow downloads, or there is no file to give.
 * - `needs_feedback`: allowed, but the campaign asks for a rating and a
 *   comment first, and they are not there yet.
 * - `ready`: the button works.
 */
export type DownloadState = "off" | "needs_feedback" | "ready";

export function downloadState(input: {
  allowDownload: boolean;
  hasFile: boolean;
  feedbackBeforeDownload: boolean;
  feedback: { rating: number | null; comment: string | null } | null;
}): DownloadState {
  if (!input.allowDownload || !input.hasFile) return "off";
  if (input.feedbackBeforeDownload && !feedbackUnlocksDownload(input.feedback)) {
    return "needs_feedback";
  }
  return "ready";
}
