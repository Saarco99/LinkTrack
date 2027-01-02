import { z } from "zod";
import type { AudioFormat } from "./audio";
import { fullTrackAccess, type FullTrackAccess } from "./pool-full-track";

/*
 * Who may download a track of the pool (ADR-0008 section 6): the artist
 * decides, for each track, and every download comes with a name.
 */

/** The first one offered is where a track starts that goes in. */
export const POOL_DOWNLOADS = ["ask", "everybody", "nobody"] as const;
export type PoolDownloads = (typeof POOL_DOWNLOADS)[number];

/** The MP3 is what listeners hear. The upload leaves only when the artist picks it. */
export const POOL_DOWNLOAD_FILES = ["mp3", "upload"] as const;
export type PoolDownloadFile = (typeof POOL_DOWNLOAD_FILES)[number];

/** What somebody reads before they download. */
export interface DownloadOffer {
  /** What the file will be. */
  format: AudioFormat;
  /** It will carry the listener's own mark. No page may say so otherwise. */
  marked: boolean;
}

/** In a private pool the artist says it for everybody there, and nobody asks. Off at first. */
export const PRIVATE_DOWNLOADS = ["nobody", ...POOL_DOWNLOAD_FILES] as const;
export const privateDownloadsSchema = z
  .enum(PRIVATE_DOWNLOADS, { error: "invalidChoice" })
  .transform((choice) => (choice === "nobody" ? null : choice));

export const poolDownloadsSchema = z.object({
  downloads: z.enum(POOL_DOWNLOADS, { error: "invalidChoice" }),
  downloadFile: z.enum(POOL_DOWNLOAD_FILES, { error: "invalidChoice" }),
});

/** Downloads one listener may start in a day (UTC), of all tracks together. */
export const DOWNLOADS_A_DAY = 20;
/** Who downloaded what, and when, is kept this long. */
export const DOWNLOAD_MONTHS = 12;

/** What a listener can do: download it, ask for it, or wait for an answer. */
export type DownloadState = "open" | "ask" | "asked";

/** Null: the page says nothing about a download. */
export function downloadState(facts: {
  downloads: PoolDownloads;
  /** Their own track. */
  own: boolean;
  /** Either side blocked the other. */
  blocked: boolean;
  /** What they asked the artist before. "Not now" is never told, so it counts as no answer. */
  question: { allowed: boolean } | null;
}): DownloadState | null {
  const { downloads, own, blocked, question } = facts;
  if (own || blocked || downloads === "nobody") return null;
  if (downloads === "everybody" || question?.allowed) return "open";
  return question ? "asked" : "ask";
}

/**
 * Whether this account may download at all now. The first day and the promise
 * are those of full tracks; the number for a day is its own.
 */
export function downloadAccess(
  listener: { signedUpAt: Date; promiseVersion: number | null; downloadsToday: number },
  now: Date,
): FullTrackAccess {
  const { downloadsToday, ...account } = listener;
  const access = fullTrackAccess({ ...account, fullTracksToday: 0 }, now);
  if (access.state !== "open" || downloadsToday < DOWNLOADS_A_DAY) return access;
  const until = new Date(now);
  until.setUTCHours(24, 0, 0, 0);
  return { state: "used_up", until };
}
