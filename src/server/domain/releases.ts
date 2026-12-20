import { z } from "zod";
import { releaseTrackBounds } from "./release-order";

export const RELEASE_TITLE_MAX = 200;

/** Error messages are codes the UI translates, as in the track form. */
export const releaseInputSchema = z.object({
  title: z
    .string({ error: "required" })
    .trim()
    .min(1, { error: "required" })
    .max(RELEASE_TITLE_MAX, { error: "tooLong" }),
  /** In the order they play. */
  trackIds: z
    .array(z.uuid({ error: "invalidChoice" }))
    .min(releaseTrackBounds.min, { error: "tooFewTracks" })
    .max(releaseTrackBounds.max, { error: "tooManyTracks" })
    .refine((ids) => new Set(ids).size === ids.length, { error: "duplicateTrack" }),
});
export type ReleaseInput = z.output<typeof releaseInputSchema>;
