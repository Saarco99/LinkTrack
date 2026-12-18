"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import type { FormState } from "@/lib/form";
import { requireAdmin } from "@/server/auth/admin";
import { signOutEverywhere, suspendUser, unsuspendUser } from "@/server/services/admin-users";

const userIdSchema = z.uuid();
const reasonSchema = z
  .string()
  .trim()
  .min(3, { error: "reason_required" })
  .max(500, { error: "reason_too_long" });

export async function suspendUserAction(
  userId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { user } = await requireAdmin();
  const raw = formData.get("reason");
  const values = { reason: typeof raw === "string" ? raw : "" };
  const id = userIdSchema.safeParse(userId);
  if (!id.success) return { status: "error", values, fieldErrors: {}, formError: "not_found" };
  const reason = reasonSchema.safeParse(values.reason);
  if (!reason.success) {
    return {
      status: "error",
      values,
      fieldErrors: { reason: reason.error.issues[0]?.message ?? "reason_required" },
    };
  }
  const result = await suspendUser({ actorUserId: user.id, userId: id.data, reason: reason.data });
  if (!result.ok) return { status: "error", values, fieldErrors: {}, formError: result.code };
  refresh();
  return { status: "saved" };
}

export async function unsuspendUserAction(userId: string): Promise<void> {
  const { user } = await requireAdmin();
  const id = userIdSchema.safeParse(userId);
  if (!id.success) return;
  await unsuspendUser({ actorUserId: user.id, userId: id.data });
  refresh();
}

export async function signOutEverywhereAction(userId: string): Promise<void> {
  const { user } = await requireAdmin();
  const id = userIdSchema.safeParse(userId);
  if (!id.success) return;
  await signOutEverywhere({ actorUserId: user.id, userId: id.data });
  refresh();
}
