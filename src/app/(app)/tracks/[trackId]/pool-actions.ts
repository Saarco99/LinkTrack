"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { fieldErrorsOf, readForm, type FieldErrors, type FormValues } from "@/lib/form";
import { requireMember } from "@/server/auth/session";
import { clipStartSchema, putInPoolSchema } from "@/server/domain/pool";
import { poolDownloadsSchema } from "@/server/domain/pool-download";
import { poolIsThereFor } from "@/server/services/listeners";
import {
  moveClip,
  putInPool,
  setDownloads,
  setTakesMessages,
  takeOutOfPool,
  type PoolProblem,
} from "@/server/services/pool";

const idSchema = z.uuid();
const FIELDS = [
  "mainGenre",
  "secondGenre",
  "thirdGenre",
  "days",
  "bpm",
  "musicalKey",
  "clipStart",
  "messages",
  "downloads",
  "downloadFile",
  "rights",
];

export type PutInPoolState =
  | { status: "idle" }
  | {
      status: "error";
      values: FormValues;
      fieldErrors: FieldErrors;
      problem: PoolProblem | "not_found" | null;
    };

/** "Put in the pool": the artist chose the genres and the time, and agreed to the statement. */
export async function putInPoolAction(
  trackId: string,
  _previous: PutInPoolState,
  formData: FormData,
): Promise<PutInPoolState> {
  const { user, membership } = await requireMember();
  const { values, input } = readForm(formData, FIELDS);
  const refused = (problem: PoolProblem | "not_found" | null, fieldErrors: FieldErrors = {}) =>
    ({ status: "error", values, fieldErrors, problem }) as const;
  if (!idSchema.safeParse(trackId).success || !(await poolIsThereFor(user)))
    return refused("not_found");
  const parsed = putInPoolSchema.safeParse(input);
  if (!parsed.success) return refused(null, fieldErrorsOf(parsed.error));
  const { workspaceId } = membership;
  const result = await putInPool({ workspaceId, trackId, userId: user.id, ...parsed.data });
  if (!result.ok) return refused(result.code);
  refresh();
  return { status: "idle" };
}

export type SavedState = "idle" | "saved" | "error";

/** The artist chose other 45 seconds for a track that is in. */
export async function moveShortAction(
  trackId: string,
  _previous: SavedState,
  formData: FormData,
): Promise<SavedState> {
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

/** Whether listeners can start a chat from this track. Works while the pool is closed too. */
export async function setTakesMessagesAction(trackId: string, on: boolean): Promise<void> {
  const { membership } = await requireMember();
  const parsed = z.object({ trackId: idSchema, on: z.boolean() }).safeParse({ trackId, on });
  if (!parsed.success) return;
  await setTakesMessages(membership.workspaceId, parsed.data.trackId, parsed.data.on);
  refresh();
}

/** Who may download it and which file, from now on. Works while the pool is closed too. */
export async function setDownloadsAction(
  trackId: string,
  _previous: SavedState,
  formData: FormData,
): Promise<SavedState> {
  const { membership } = await requireMember();
  const parsed = poolDownloadsSchema.safeParse({
    downloads: formData.get("downloads"),
    downloadFile: formData.get("downloadFile"),
  });
  if (!idSchema.safeParse(trackId).success || !parsed.success) return "error";
  if (!(await setDownloads(membership.workspaceId, trackId, parsed.data))) return "error";
  refresh();
  return "saved";
}
