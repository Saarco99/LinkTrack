"use server";

import { refresh } from "next/cache";
import { fieldErrorsOf, readForm, type FormState } from "@/lib/form";
import { requireMember } from "@/server/auth/session";
import { ARTIST_PROFILE_FIELDS, artistProfileInputSchema } from "@/server/domain/artist-profile";
import { saveArtistProfile } from "@/server/repositories/artist-profile";
import { rewriteSharedDrafts } from "@/server/repositories/campaigns";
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
  await rewriteSharedDrafts(membership.workspaceId, "profile");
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
