"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { fieldErrorsOf, readForm, type FormState } from "@/lib/form";
import { requireMember } from "@/server/auth/session";
import { waveformSchema } from "@/server/domain/audio";
import { draftCampaignsForNewTrack } from "@/server/repositories/campaign-presets";
import { TRACK_FIELDS, trackInputSchema } from "@/server/domain/tracks";
import { deleteTrackAsset, makePrimaryTrackAsset } from "@/server/repositories/track-assets";
import { createTrack, setTrackArchived, updateTrack } from "@/server/repositories/tracks";
import { saveWaveform } from "@/server/repositories/track-audio";
import { addTrackAssetFromLink } from "@/server/services/track-assets";
import { removeTrackAudio } from "@/server/services/track-audio";

// Bound ids come back from the browser, so they are checked like any input.
// The repositories scope every query to the member's workspace on top of this.
const idSchema = z.uuid();
const notFound: FormState = { status: "error", values: {}, fieldErrors: {}, formError: "notFound" };

export async function createTrackAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { user, membership } = await requireMember();
  const { values, input } = readForm(formData, TRACK_FIELDS);
  const parsed = trackInputSchema.safeParse(input);
  if (!parsed.success) return { status: "error", values, fieldErrors: fieldErrorsOf(parsed.error) };
  const { id } = await createTrack(membership.workspaceId, parsed.data);
  // The new-track automation drafts campaigns; the artist still approves them.
  const drafted = await draftCampaignsForNewTrack(membership.workspaceId, id, user.id);
  redirect(drafted.length > 0 ? `/tracks/${id}?drafted=${drafted.length}` : `/tracks/${id}`);
}

export async function updateTrackAction(
  trackId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { membership } = await requireMember();
  if (!idSchema.safeParse(trackId).success) return notFound;
  const { values, input } = readForm(formData, TRACK_FIELDS);
  const parsed = trackInputSchema.safeParse(input);
  if (!parsed.success) return { status: "error", values, fieldErrors: fieldErrorsOf(parsed.error) };
  if (!(await updateTrack(membership.workspaceId, trackId, parsed.data))) return notFound;
  refresh();
  return { status: "saved" };
}

export async function setTrackArchivedAction(trackId: string, archived: boolean): Promise<void> {
  const { membership } = await requireMember();
  if (!idSchema.safeParse(trackId).success || typeof archived !== "boolean") return;
  await setTrackArchived(membership.workspaceId, trackId, archived);
  refresh();
}

const assetFormSchema = z.object({
  url: z.string({ error: "required" }).max(2000, { error: "tooLong" }),
  purpose: z.enum(["stream", "download"], { error: "invalidChoice" }),
});

export async function addTrackAssetAction(
  trackId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { membership } = await requireMember();
  if (!idSchema.safeParse(trackId).success) return notFound;
  const { values, input } = readForm(formData, ["url", "purpose"]);
  const parsed = assetFormSchema.safeParse(input);
  if (!parsed.success) return { status: "error", values, fieldErrors: fieldErrorsOf(parsed.error) };
  const result = await addTrackAssetFromLink(membership.workspaceId, trackId, parsed.data);
  if (!result.ok) return { status: "error", values, fieldErrors: { url: result.error } };
  refresh();
  return { status: "saved" };
}

export async function removeTrackAssetAction(assetId: string): Promise<void> {
  const { membership } = await requireMember();
  if (!idSchema.safeParse(assetId).success) return;
  await deleteTrackAsset(membership.workspaceId, assetId);
  refresh();
}

export async function makePrimaryTrackAssetAction(assetId: string): Promise<void> {
  const { membership } = await requireMember();
  if (!idSchema.safeParse(assetId).success) return;
  await makePrimaryTrackAsset(membership.workspaceId, assetId);
  refresh();
}

/** The waveform the browser computed from the file it just uploaded. */
export async function saveWaveformAction(
  trackId: string,
  audioId: string,
  waveform: unknown,
): Promise<{ ok: boolean }> {
  const { membership } = await requireMember();
  const parsed = waveformSchema.safeParse(waveform);
  if (!idSchema.safeParse(trackId).success || !idSchema.safeParse(audioId).success) {
    return { ok: false };
  }
  if (!parsed.success) return { ok: false };
  const ok = await saveWaveform(membership.workspaceId, trackId, audioId, parsed.data);
  refresh();
  return { ok };
}

export async function removeTrackAudioAction(trackId: string): Promise<void> {
  const { membership } = await requireMember();
  if (!idSchema.safeParse(trackId).success) return;
  await removeTrackAudio(membership.workspaceId, trackId);
  refresh();
}
