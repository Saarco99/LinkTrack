"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { fieldErrorsOf, readForm, type FormState } from "@/lib/form";
import { requireMember } from "@/server/auth/session";
import { waveformSchema } from "@/server/domain/waveform";
import type { ImportedTrackDetails } from "@/server/domain/soundcloud-import";
import { parseAssetLink } from "@/server/domain/track-assets";
import { draftCampaignsForNewTrack } from "@/server/repositories/campaign-presets";
import { rewriteSharedDrafts } from "@/server/repositories/campaigns";
import { TRACK_FIELDS, trackInputSchema } from "@/server/domain/tracks";
import {
  deleteTrackAsset,
  makePrimaryTrackAsset,
  trackOfAsset,
} from "@/server/repositories/track-assets";
import type { RemoveAudioResult } from "@/server/repositories/audio-removal";
import { createTrack, setTrackArchived, updateTrack } from "@/server/repositories/tracks";
import { saveWaveform } from "@/server/repositories/track-audio";
import { expandSoundCloudLink, lookupSoundCloudDetails } from "@/server/services/soundcloud";
import { addTrackAssetFromLink, type AddTrackAssetError } from "@/server/services/track-assets";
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
  const query = new URLSearchParams();
  // The SoundCloud link the details were filled in from becomes the stream link.
  const soundcloudUrl = formData.get("soundcloudUrl");
  if (typeof soundcloudUrl === "string" && soundcloudUrl.trim() !== "") {
    const added = await addTrackAssetFromLink(membership.workspaceId, id, {
      url: soundcloudUrl,
      purpose: "stream",
    });
    if (!added.ok) query.set("soundcloud", "failed");
  }
  // The new-track automation drafts campaigns; the artist still approves them.
  const drafted = await draftCampaignsForNewTrack(membership.workspaceId, id, user.id);
  if (drafted.length > 0) query.set("drafted", String(drafted.length));
  redirect(query.size > 0 ? `/tracks/${id}?${query}` : `/tracks/${id}`);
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
  await rewriteSharedDrafts(membership.workspaceId, { trackId });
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
  // A message can name the track's SoundCloud page, and had no text without one.
  await rewriteSharedDrafts(membership.workspaceId, { trackId });
  refresh();
  return { status: "saved" };
}

/** Removing audio: done, or first a question, with how many people would get an empty page. */
export type RemoveAudioState = { status: "idle" } | { status: "confirm"; people: number };

// What the artist agreed to. Anything else is no answer, so they are asked.
const agreedPeopleSchema = z.coerce.number().int().min(0).catch(0);

function afterRemoval(result: RemoveAudioResult): RemoveAudioState {
  if (!result.ok && result.error === "people_wait") {
    return { status: "confirm", people: result.people };
  }
  refresh();
  return { status: "idle" };
}

export async function removeTrackAssetAction(
  assetId: string,
  _previous: RemoveAudioState,
  formData: FormData,
): Promise<RemoveAudioState> {
  const { membership } = await requireMember();
  if (!idSchema.safeParse(assetId).success) return { status: "idle" };
  const agreed = agreedPeopleSchema.parse(formData.get("agreedPeople"));
  const trackId = await trackOfAsset(membership.workspaceId, assetId);
  const result = await deleteTrackAsset(membership.workspaceId, assetId, agreed);
  // A message that names the track's SoundCloud page has no text without one.
  if (result.ok && trackId) await rewriteSharedDrafts(membership.workspaceId, { trackId });
  return afterRemoval(result);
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

export async function removeTrackAudioAction(
  trackId: string,
  agreedPeople: number,
): Promise<RemoveAudioState> {
  const { membership } = await requireMember();
  if (!idSchema.safeParse(trackId).success) return { status: "idle" };
  const agreed = agreedPeopleSchema.parse(agreedPeople);
  return afterRemoval(await removeTrackAudio(membership.workspaceId, trackId, agreed));
}

export type SoundCloudImportResult =
  | { ok: true; url: string; details: ImportedTrackDetails }
  | { ok: false; error: AddTrackAssetError | "not_soundcloud" };

/** Track details from a pasted SoundCloud link, to fill in the new-track form. */
export async function lookupSoundCloudAction(url: unknown): Promise<SoundCloudImportResult> {
  await requireMember();
  if (typeof url !== "string" || url.length > 2000) return { ok: false, error: "invalid_url" };
  const parsed = parseAssetLink(await expandSoundCloudLink(url));
  if (!parsed.ok) return parsed;
  if (parsed.link.kind === "dropbox") return { ok: false, error: "not_soundcloud" };
  const found = await lookupSoundCloudDetails(parsed.link.url);
  return found.ok ? { ok: true, url: parsed.link.url, details: found.details } : found;
}
