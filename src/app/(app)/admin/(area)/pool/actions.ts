"use server";

import { refresh } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { fieldErrorsOf, readForm, type FormState } from "@/lib/form";
import { requireAdmin } from "@/server/auth/admin";
import { adminReasonSchema } from "@/server/domain/pool-reports";
import { decideAboutComment } from "@/server/services/pool-comment-reports";
import { sendPoolEmails } from "@/server/services/pool-emails";
import {
  blockFromPool,
  keepInPool,
  putBackInPool,
  removeFromPool,
  unblockFromPool,
  type Reporter,
} from "@/server/services/pool-reports";

const idSchema = z.uuid();
const TOO_LATE = "tooLate";

/** Everybody reads the title they reported, not what the artist calls the track now. */
async function tellReporters(
  reporters: readonly Reporter[],
  kind: "decidedTakenOut" | "decidedKept",
): Promise<void> {
  for (const person of reporters) await sendPoolEmails([person], { kind, track: person.track });
}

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
  if (done) {
    after(async () => {
      await sendPoolEmails(done.owners, { kind: "takenOut", track: done.track, reason });
      await tellReporters(done.reporters, "decidedTakenOut");
    });
  }
  // Another admin was first: the artist has that reason, and this one is not kept.
  if (!done?.changed) return { status: "error", values, fieldErrors: {}, formError: TOO_LATE };
  refresh();
  return { status: "saved" };
}

/** Deletes a comment a listener wrote to an artist, and tells both of them. */
export async function deleteCommentAction(
  reportId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { user } = await requireAdmin();
  const { values, input } = readForm(formData, ["reason"]);
  const parsed = adminReasonSchema.safeParse(input);
  if (!parsed.success) return { status: "error", values, fieldErrors: fieldErrorsOf(parsed.error) };
  const { reason } = parsed.data;
  const done = idSchema.safeParse(reportId).success
    ? await decideAboutComment({ reportId, adminUserId: user.id, deleteBecause: reason })
    : null;
  if (!done) return { status: "error", values, fieldErrors: {}, formError: TOO_LATE };
  const { track, writer, reporter } = done;
  after(async () => {
    if (writer) await sendPoolEmails([writer], { kind: "commentDeleted", track, reason });
    if (reporter) await sendPoolEmails([reporter], { kind: "commentGone", track });
  });
  refresh();
  return { status: "saved" };
}

export async function keepCommentAction(reportId: string): Promise<void> {
  const { user } = await requireAdmin();
  if (!idSchema.safeParse(reportId).success) return;
  const done = await decideAboutComment({ reportId, adminUserId: user.id, deleteBecause: null });
  if (done?.reporter) {
    const { track, reporter } = done;
    after(() => sendPoolEmails([reporter], { kind: "commentStays", track }));
  }
  refresh();
}

/** The reports are answered and the track stays. */
export async function keepInPoolAction(trackId: string): Promise<void> {
  const { user } = await requireAdmin();
  if (!idSchema.safeParse(trackId).success) return;
  const done = await keepInPool({ trackId, adminUserId: user.id });
  if (done) {
    after(() => tellReporters(done.reporters, "decidedKept"));
  }
  refresh();
}

export async function putBackInPoolAction(trackId: string): Promise<void> {
  const { user } = await requireAdmin();
  if (!idSchema.safeParse(trackId).success) return;
  const done = await putBackInPool({ trackId, adminUserId: user.id });
  if (done) {
    const kind = done.isIn ? "back" : "mayReturn";
    after(() => sendPoolEmails(done.owners, { kind, track: done.track }));
  }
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
