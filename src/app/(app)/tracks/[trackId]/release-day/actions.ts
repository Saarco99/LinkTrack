"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { fieldErrorsOf, readForm, type FormState, type FormValues } from "@/lib/form";
import { requireMember } from "@/server/auth/session";
import { RELEASE_DAY_FIELDS, isOutBy, releaseDayInputSchema } from "@/server/domain/release-day";
import {
  countWaitingMessages,
  getReleaseDay,
  saveReleaseDay,
  undoReleaseDay,
} from "@/server/services/release-day";

// Bound ids come back from the browser, so they are checked like any input.
const idSchema = z.uuid();

export type ReleaseDayFormState =
  | FormState
  /** The date puts the track out at once: asked first, with how many messages still wait. */
  | { status: "confirm"; values: FormValues; waiting: number };

/**
 * Saves release day, then shows the track: out now, or set ahead. A date that
 * has begun puts the track out only when the form says the artist was asked
 * about that very date.
 */
export async function saveReleaseDayAction(
  trackId: string,
  _previous: ReleaseDayFormState,
  formData: FormData,
): Promise<ReleaseDayFormState> {
  const { user, membership } = await requireMember();
  if (!idSchema.safeParse(trackId).success) {
    return { status: "error", values: {}, fieldErrors: {}, formError: "notFound" };
  }
  const { values, input } = readForm(formData, RELEASE_DAY_FIELDS);
  const parsed = releaseDayInputSchema.safeParse(input);
  if (!parsed.success) return { status: "error", values, fieldErrors: fieldErrorsOf(parsed.error) };
  const view = await getReleaseDay(membership.workspaceId, trackId);
  if (
    view !== null &&
    view.releasedAt === null &&
    isOutBy(parsed.data.releaseDate, view.timeZone, new Date()) &&
    formData.get("confirmed") !== parsed.data.releaseDate
  ) {
    const waiting = await countWaitingMessages(membership.workspaceId, trackId);
    return { status: "confirm", values, waiting };
  }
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
