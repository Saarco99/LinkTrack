"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { fieldErrorsOf, readForm, type FormState } from "@/lib/form";
import { requireMember } from "@/server/auth/session";
import { RELEASE_DAY_FIELDS, releaseDayInputSchema } from "@/server/domain/release-day";
import { saveReleaseDay, undoReleaseDay } from "@/server/services/release-day";

// Bound ids come back from the browser, so they are checked like any input.
const idSchema = z.uuid();

/** Saves release day, then shows the track: out now, or set ahead. */
export async function saveReleaseDayAction(
  trackId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { user, membership } = await requireMember();
  if (!idSchema.safeParse(trackId).success) {
    return { status: "error", values: {}, fieldErrors: {}, formError: "notFound" };
  }
  const { values, input } = readForm(formData, RELEASE_DAY_FIELDS);
  const parsed = releaseDayInputSchema.safeParse(input);
  if (!parsed.success) return { status: "error", values, fieldErrors: fieldErrorsOf(parsed.error) };
  const saved = await saveReleaseDay(membership.workspaceId, trackId, parsed.data, user.id);
  if (!saved.ok) return { status: "error", values, fieldErrors: {}, formError: "notFound" };
  redirect(`/tracks/${trackId}?releaseDay=${saved.out ? "out" : "scheduled"}#release-day-heading`);
}

/** "Not out yet": the private listening pages come back. */
export async function undoReleaseDayAction(trackId: string): Promise<void> {
  const { user, membership } = await requireMember();
  if (!idSchema.safeParse(trackId).success) return;
  await undoReleaseDay(membership.workspaceId, trackId, user.id);
  refresh();
}
