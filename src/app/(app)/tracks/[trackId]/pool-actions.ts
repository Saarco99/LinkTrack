"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { fieldErrorsOf, readForm, type FieldErrors, type FormValues } from "@/lib/form";
import { requireMember } from "@/server/auth/session";
import { putInPoolSchema } from "@/server/domain/pool";
import { poolIsThereFor } from "@/server/services/listeners";
import { putInPool, takeOutOfPool, type PoolProblem } from "@/server/services/pool";

const idSchema = z.uuid();
const FIELDS = ["mainGenre", "secondGenre", "thirdGenre", "days", "rights"];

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

/** Works while the pool is closed too: a track can always be taken back. */
export async function takeOutOfPoolAction(trackId: string): Promise<void> {
  const { membership } = await requireMember();
  if (!idSchema.safeParse(trackId).success) return;
  await takeOutOfPool(membership.workspaceId, trackId);
  refresh();
}
