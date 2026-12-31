"use server";

import { refresh } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import type { ReportState } from "@/components/pool/report-form";
import { fieldErrorsOf, readForm, type FieldErrors, type FormValues } from "@/lib/form";
import { requireMember } from "@/server/auth/session";
import { clipStartSchema, putInPoolSchema } from "@/server/domain/pool";
import { REPORT_FIELDS, reportSchema } from "@/server/domain/pool-reports";
import { poolIsThereFor } from "@/server/services/listeners";
import { moveClip, putInPool, takeOutOfPool, type PoolProblem } from "@/server/services/pool";
import { reportComment } from "@/server/services/pool-comment-reports";
import { sendPoolEmails } from "@/server/services/pool-emails";

const idSchema = z.uuid();
const FIELDS = ["mainGenre", "secondGenre", "thirdGenre", "days", "clipStart", "rights"];

export type PutInPoolState =
  | { status: "idle" }
  | {
      status: "error";
      values: FormValues;
      fieldErrors: FieldErrors;
      problem: PoolProblem | "not_found" | null;
    };

/** "Put in the pool": the artist chose the genres and the time, and confirmed the rights. */
export async function putInPoolAction(
  trackId: string,
  _previous: PutInPoolState,
  formData: FormData,
): Promise<PutInPoolState> {
  const { user, membership } = await requireMember();
  const { values, input } = readForm(formData, FIELDS);
  const refused = (problem: PoolProblem | "not_found" | null, fieldErrors: FieldErrors = {}) =>
    ({ status: "error", values, fieldErrors, problem }) as const;
  if (!poolIsThereFor(user) || !idSchema.safeParse(trackId).success) return refused("not_found");
  const parsed = putInPoolSchema.safeParse(input);
  if (!parsed.success) return refused(null, fieldErrorsOf(parsed.error));
  const { workspaceId } = membership;
  const result = await putInPool({ workspaceId, trackId, userId: user.id, ...parsed.data });
  if (!result.ok) return refused(result.code);
  refresh();
  return { status: "idle" };
}

export type MoveShortState = "idle" | "saved" | "error";

/** The artist chose other 45 seconds for a track that is in. */
export async function moveShortAction(
  trackId: string,
  _previous: MoveShortState,
  formData: FormData,
): Promise<MoveShortState> {
  const { membership } = await requireMember();
  const parsed = clipStartSchema.safeParse({ clipStart: formData.get("clipStart") });
  if (!idSchema.safeParse(trackId).success || !parsed.success) return "error";
  if (!(await moveClip(membership.workspaceId, trackId, parsed.data.clipStart))) return "error";
  refresh();
  return "saved";
}

/** Works while the pool is closed too: a track can always be taken back. */
export async function takeOutOfPoolAction(trackId: string): Promise<void> {
  const { membership } = await requireMember();
  if (!idSchema.safeParse(trackId).success) return;
  await takeOutOfPool(membership.workspaceId, trackId);
  refresh();
}

/** The artist reports what a listener wrote. The emails go out after the answer. */
export async function reportCommentAction(
  noteId: string,
  _previous: ReportState,
  formData: FormData,
): Promise<ReportState> {
  const { user, membership } = await requireMember();
  const { values, input } = readForm(formData, REPORT_FIELDS);
  if (!idSchema.safeParse(noteId).success) {
    return { status: "error", values, fieldErrors: {}, problem: "gone" };
  }
  const parsed = reportSchema.safeParse(input);
  if (!parsed.success) {
    return { status: "error", values, fieldErrors: fieldErrorsOf(parsed.error), problem: null };
  }
  const result = await reportComment({
    workspaceId: membership.workspaceId,
    userId: user.id,
    noteId,
    ...parsed.data,
  });
  if (!result.ok) return { status: "error", values, fieldErrors: {}, problem: result.code };
  const { track, reporter, admins } = result;
  after(async () => {
    await sendPoolEmails([reporter], { kind: "commentReported", track });
    await sendPoolEmails(admins, { kind: "newCommentReport", track });
  });
  return { status: "sent" };
}
