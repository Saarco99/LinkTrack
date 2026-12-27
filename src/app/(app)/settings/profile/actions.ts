"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { fieldErrorsOf, readForm, type FormState, type FormValues } from "@/lib/form";
import { requireMember } from "@/server/auth/session";
import { ARTIST_PROFILE_FIELDS, artistProfileInputSchema } from "@/server/domain/artist-profile";
import { timeZoneInputSchema } from "@/server/domain/artist-time-zone";
import { saveArtistProfile } from "@/server/repositories/artist-profile";
import { saveWorkspaceTimeZone } from "@/server/repositories/workspace-time-zone";
import { removeArtistPicture } from "@/server/services/artist-picture";
import { trackLabel } from "../../campaigns/labels";

export async function saveProfileAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { membership } = await requireMember();
  const { values, input } = readForm(formData, ARTIST_PROFILE_FIELDS);
  const parsed = artistProfileInputSchema.safeParse(input);
  if (!parsed.success) return { status: "error", values, fieldErrors: fieldErrorsOf(parsed.error) };
  await saveArtistProfile(membership.workspaceId, parsed.data);
  refresh();
  return { status: "saved" };
}

/** Names shown in the question; any further tracks are counted. */
const MAX_NAMED_TRACKS = 3;

export type TimeZoneFormState =
  | FormState
  /** Tracks would come out at once in this zone: asked first, nothing saved yet. */
  | {
      status: "confirm";
      values: FormValues;
      timeZone: string;
      trackIds: string[];
      names: string[];
      /** The first track's release date, as YYYY-MM-DD. */
      releaseDate: string;
    };

// The answer comes back from the browser, so it is checked like any input.
const answerSchema = z.object({
  timeZone: z.string().max(100),
  trackIds: z.array(z.uuid()).max(1000),
});

/**
 * Saves the artist's zone. Only the owner may: it decides when their daily
 * digest comes and when their tracks go out. When release days have begun there and not in the
 * zone in use, the tracks come out, so that needs an answer to the question
 * about this very zone and these tracks.
 */
export async function saveTimeZoneAction(
  _previous: TimeZoneFormState,
  formData: FormData,
): Promise<TimeZoneFormState> {
  const { user, membership } = await requireMember();
  const { values, input } = readForm(formData, ["timeZone"]);
  if (membership.role !== "owner") {
    return { status: "error", values, fieldErrors: { timeZone: "notOwner" } };
  }
  const parsed = timeZoneInputSchema.safeParse(input);
  if (!parsed.success) return { status: "error", values, fieldErrors: fieldErrorsOf(parsed.error) };
  const { timeZone } = parsed.data;
  const answer = answerSchema.safeParse({
    timeZone: formData.get("confirmed"),
    trackIds: formData.getAll("askedTrack"),
  });
  const saved = await saveWorkspaceTimeZone(
    membership.workspaceId,
    user.id,
    timeZone,
    answer.success ? answer.data : null,
  );
  switch (saved.kind) {
    case "not_found":
      return { status: "error", values, fieldErrors: { timeZone: "generic" } };
    case "confirm":
      return {
        status: "confirm",
        values,
        timeZone,
        trackIds: saved.tracks.map((track) => track.trackId),
        names: saved.tracks
          .slice(0, MAX_NAMED_TRACKS)
          .map((track) => trackLabel(track.title, track.version)),
        releaseDate: saved.tracks[0]?.releaseDate ?? "",
      };
    case "saved":
      refresh();
      return { status: "saved" };
  }
}

/** Uploads go through PUT /api/profile/picture; removing needs no body. */
export async function removePictureAction(): Promise<{ removed: boolean }> {
  const { membership } = await requireMember();
  const removed = await removeArtistPicture(membership.workspaceId);
  refresh();
  return { removed };
}
