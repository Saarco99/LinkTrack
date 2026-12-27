"use server";

import { refresh } from "next/cache";
import { fieldErrorsOf, readForm, type FormState } from "@/lib/form";
import { requireMember } from "@/server/auth/session";
import { ARTIST_PROFILE_FIELDS, artistProfileInputSchema } from "@/server/domain/artist-profile";
import { timeZoneInputSchema } from "@/server/domain/artist-time-zone";
import { saveArtistProfile } from "@/server/repositories/artist-profile";
import { saveWorkspaceTimeZone } from "@/server/repositories/workspace-time-zone";
import { removeArtistPicture } from "@/server/services/artist-picture";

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

export async function saveTimeZoneAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { user, membership } = await requireMember();
  const { values, input } = readForm(formData, ["timeZone"]);
  const parsed = timeZoneInputSchema.safeParse(input);
  if (!parsed.success) return { status: "error", values, fieldErrors: fieldErrorsOf(parsed.error) };
  const saved = await saveWorkspaceTimeZone(membership.workspaceId, user.id, parsed.data.timeZone);
  if (!saved) return { status: "error", values, fieldErrors: { timeZone: "generic" } };
  refresh();
  return { status: "saved" };
}

/** Uploads go through PUT /api/profile/picture; removing needs no body. */
export async function removePictureAction(): Promise<{ removed: boolean }> {
  const { membership } = await requireMember();
  const removed = await removeArtistPicture(membership.workspaceId);
  refresh();
  return { removed };
}
