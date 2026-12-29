"use server";

import { refresh } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { fieldErrorsOf, readForm, type FormState } from "@/lib/form";
import { requireAdmin } from "@/server/auth/admin";
import { adminReasonSchema } from "@/server/domain/pool-reports";
import { sendPoolEmails } from "@/server/services/pool-emails";
import {
  blockFromPool,
  keepInPool,
  putBackInPool,
  removeFromPool,
  unblockFromPool,
} from "@/server/services/pool-reports";

const idSchema = z.uuid();
const TOO_LATE = "tooLate";

/** Takes a track out for everybody, and tells the artist and whoever reported it. */
export async function removeFromPoolAction(
  trackId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { user } = await requireAdmin();
  const { values, input } = readForm(formData, ["reason"]);
  const parsed = adminReasonSchema.safeParse(input);
  if (!parsed.success) return { status: "error", values, fieldErrors: fieldErrorsOf(parsed.error) };
  const { reason } = parsed.data;
  const done = idSchema.safeParse(trackId).success
    ? await removeFromPool({ trackId, adminUserId: user.id, reason })
    : null;
  if (!done) return { status: "error", values, fieldErrors: {}, formError: TOO_LATE };
  after(async () => {
    await sendPoolEmails(done.owners, { kind: "takenOut", track: done.track, reason });
    await sendPoolEmails(done.reporters, { kind: "decidedTakenOut", track: done.track });
  });
  refresh();
  return { status: "saved" };
}

/** The reports are answered and the track stays. */
export async function keepInPoolAction(trackId: string): Promise<void> {
  const { user } = await requireAdmin();
  if (!idSchema.safeParse(trackId).success) return;
  const done = await keepInPool({ trackId, adminUserId: user.id });
  if (done) {
    after(() => sendPoolEmails(done.reporters, { kind: "decidedKept", track: done.track }));
  }
  refresh();
}

export async function putBackInPoolAction(trackId: string): Promise<void> {
  const { user } = await requireAdmin();
  if (!idSchema.safeParse(trackId).success) return;
  const done = await putBackInPool({ trackId, adminUserId: user.id });
  if (done) after(() => sendPoolEmails(done.owners, { kind: "back", track: done.track }));
  refresh();
}

export async function blockFromPoolAction(
  userId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { user } = await requireAdmin();
  const { values, input } = readForm(formData, ["reason"]);
  const parsed = adminReasonSchema.safeParse(input);
  if (!parsed.success) return { status: "error", values, fieldErrors: fieldErrorsOf(parsed.error) };
  const { reason } = parsed.data;
  if (idSchema.safeParse(userId).success) {
    const person = await blockFromPool({ userId, adminUserId: user.id, reason });
    if (person) after(() => sendPoolEmails([person], { kind: "blocked", reason }));
  }
  refresh();
  return { status: "saved" };
}

export async function unblockFromPoolAction(userId: string): Promise<void> {
  const { user } = await requireAdmin();
  if (!idSchema.safeParse(userId).success) return;
  await unblockFromPool({ userId, adminUserId: user.id });
  refresh();
}
