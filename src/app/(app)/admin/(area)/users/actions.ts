"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { fieldErrorsOf, readForm, type FormState } from "@/lib/form";
import { requireAdmin } from "@/server/auth/admin";
import { isPersonalCopy } from "@/server/services/licence";
import { GIVEN_PLAN_IDS, planEndOfDay } from "@/server/domain/plans";
import {
  givePlan,
  removeGivenPlan,
  signOutEverywhere,
  suspendUser,
  unsuspendUser,
} from "@/server/services/admin-users";

const userIdSchema = z.uuid();
const reasonSchema = z
  .string()
  .trim()
  .min(3, { error: "reason_required" })
  .max(500, { error: "reason_too_long" });

const grantSchema = z.object({
  plan: z.enum(GIVEN_PLAN_IDS, { error: "plan_required" }),
  endsAt: z.iso
    .date({ error: "end_invalid" })
    .transform(planEndOfDay)
    .refine((endsAt) => endsAt > new Date(), { error: "end_in_past" })
    .optional(),
  note: z
    .string({ error: "note_required" })
    .min(3, { error: "note_required" })
    .max(200, { error: "note_too_long" }),
});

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

export async function grantPlanAction(
  userId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { user } = await requireAdmin();
  const { values, input } = readForm(formData, ["plan", "endsAt", "note"]);
  const id = userIdSchema.safeParse(userId);
  // A personal copy has no plans to give (ADR 0005); the form is hidden there.
  if (!id.success || isPersonalCopy())
    return { status: "error", values, fieldErrors: {}, formError: "not_found" };
  const grant = grantSchema.safeParse(input);
  if (!grant.success) {
    return { status: "error", values, fieldErrors: fieldErrorsOf(grant.error) };
  }
  const { plan, endsAt, note } = grant.data;
  const result = await givePlan({
    actorUserId: user.id,
    userId: id.data,
    plan,
    endsAt: endsAt ?? null,
    note,
  });
  if (!result.ok) return { status: "error", values, fieldErrors: {}, formError: result.code };
  refresh();
  return { status: "saved" };
}

export async function revokePlanAction(userId: string): Promise<void> {
  const { user } = await requireAdmin();
  const id = userIdSchema.safeParse(userId);
  if (!id.success) return;
  await removeGivenPlan({ actorUserId: user.id, userId: id.data });
  refresh();
}
