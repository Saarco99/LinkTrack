"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { fieldErrorsOf, readForm, type FormState } from "@/lib/form";
import { requireMember } from "@/server/auth/session";
import { parseSubjectValue } from "@/server/domain/campaign-subject";
import { campaignPresetSchema, PRESET_FIELDS } from "@/server/domain/campaigns";
import {
  deletePreset,
  draftCampaignFromPreset,
  savePreset,
} from "@/server/repositories/campaign-presets";

const idSchema = z.uuid();

export async function savePresetAction(
  presetId: string | null,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { membership } = await requireMember();
  const { values, input } = readForm(formData, PRESET_FIELDS);
  if (presetId !== null && !idSchema.safeParse(presetId).success) {
    return { status: "error", values, fieldErrors: {}, formError: "notFound" };
  }
  const parsed = campaignPresetSchema.safeParse(input);
  if (!parsed.success) {
    return { status: "error", values, fieldErrors: fieldErrorsOf(parsed.error) };
  }
  // Message text is stored as typed, like the campaign composer does.
  const saved = await savePreset(membership.workspaceId, presetId, {
    ...parsed.data,
    subject: values.subject ?? parsed.data.subject,
    body: values.body ?? parsed.data.body,
  });
  if (!saved.ok) {
    return saved.error === "not_found"
      ? { status: "error", values, fieldErrors: {}, formError: "notFound" }
      : { status: "error", values, fieldErrors: { channelAccountId: "invalidChoice" } };
  }
  redirect("/campaigns/presets?saved=1");
}

export async function deletePresetAction(presetId: string): Promise<void> {
  const { membership } = await requireMember();
  if (idSchema.safeParse(presetId).success) await deletePreset(membership.workspaceId, presetId);
  redirect("/campaigns/presets");
}

/** One click from a track or a release: a whole campaign drafted, opened at its review step. */
export async function draftFromPresetAction(formData: FormData): Promise<void> {
  const { user, membership } = await requireMember();
  const presetId = idSchema.safeParse(formData.get("presetId"));
  const subject = parseSubjectValue(formData.get("trackId"));
  if (!presetId.success || !subject) return;
  const result = await draftCampaignFromPreset(
    membership.workspaceId,
    presetId.data,
    subject,
    user.id,
  );
  if (!result.ok) return;
  redirect(`/campaigns/${result.campaignId}${result.messageRefused ? "/message" : ""}`);
}
