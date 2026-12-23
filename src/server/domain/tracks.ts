import { z } from "zod";

export const TRACK_STATUSES = ["unreleased", "scheduled", "released"] as const;
export type TrackStatus = (typeof TRACK_STATUSES)[number];

const MAX_DURATION_SECONDS = 4 * 60 * 60;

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

const text = (max: number) => z.string().max(max, { error: "tooLong" });

const duration = z.string().transform((value, ctx) => {
  const seconds = parseDuration(value);
  if (seconds === undefined || seconds > MAX_DURATION_SECONDS) {
    ctx.addIssue({ code: "custom", message: "invalidDuration" });
    return z.NEVER;
  }
  return seconds;
});

/**
 * Validates the track form. Error messages are codes the UI translates. Empty
 * fields arrive as undefined (see readForm), so "optional" means "may be blank".
 */
export const trackInputSchema = z
  .object({
    title: z
      .string({ error: "required" })
      .min(1, { error: "required" })
      .max(200, { error: "tooLong" }),
    version: text(100).optional(),
    artistDisplay: text(200).optional(),
    bpm: z
      .string()
      .regex(/^\d{1,3}$/, { error: "invalidNumber" })
      .transform(Number)
      .pipe(z.number().min(40, { error: "outOfRange" }).max(250, { error: "outOfRange" }))
      .optional(),
    musicalKey: text(20).optional(),
    genre: text(60).optional(),
    artworkUrl: z
      .string()
      .max(2000, { error: "tooLong" })
      .pipe(z.url({ protocol: /^https$/, error: "invalidUrl" }))
      .optional(),
    status: z.enum(TRACK_STATUSES, { error: "invalidChoice" }).default("unreleased"),
    releaseDate: z.iso.date({ error: "invalidDate" }).optional(),
    durationSeconds: duration
      .refine((seconds) => seconds > 0, { error: "invalidDuration" })
      .optional(),
    highlightSeconds: duration.optional(),
    notes: text(5000).optional(),
  })
  .superRefine((track, ctx) => {
    if (
      track.highlightSeconds !== undefined &&
      track.durationSeconds !== undefined &&
      track.highlightSeconds >= track.durationSeconds
    ) {
      ctx.addIssue({ code: "custom", path: ["highlightSeconds"], message: "highlightAfterEnd" });
    }
  });

export type TrackInput = z.output<typeof trackInputSchema>;

export const TRACK_FIELDS = [
  "title",
  "version",
  "artistDisplay",
  "bpm",
  "musicalKey",
  "genre",
  "artworkUrl",
  "status",
  "releaseDate",
  "durationSeconds",
  "highlightSeconds",
  "notes",
] as const satisfies readonly (keyof TrackInput)[];
