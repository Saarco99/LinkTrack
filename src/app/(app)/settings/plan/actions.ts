"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { requireMember } from "@/server/auth/session";
import { BILLING_INTERVALS } from "@/server/domain/billing";
import { PRICED_PLAN_IDS } from "@/server/domain/plan-settings";
import {
  openBillingPortal,
  refreshSubscription,
  startCheckout,
  type BillingLinkResult,
} from "@/server/services/billing";

export type BillingActionState =
  | { status: "idle" }
  | { status: "error"; code: "not_owner" | Extract<BillingLinkResult, { ok: false }>["code"] };

const choiceSchema = z.object({
  plan: z.enum(PRICED_PLAN_IDS),
  interval: z.enum(BILLING_INTERVALS),
});

/** Opens the payment company's page for one plan. Nothing is charged before the artist pays there. */
export async function buyPlanAction(
  _previous: BillingActionState,
  formData: FormData,
): Promise<BillingActionState> {
  const { user, membership } = await requireMember();
  if (membership.role !== "owner") return { status: "error", code: "not_owner" };
  const choice = choiceSchema.safeParse({
    plan: formData.get("plan"),
    interval: formData.get("interval"),
  });
  if (!choice.success) return { status: "error", code: "not_for_sale" };
  const result = await startCheckout({
    workspaceId: membership.workspaceId,
    email: user.email,
    ...choice.data,
  });
  if (!result.ok) return { status: "error", code: result.code };
  redirect(result.url);
}

export async function manageBillingAction(): Promise<BillingActionState> {
  const { membership } = await requireMember();
  if (membership.role !== "owner") return { status: "error", code: "not_owner" };
  const result = await openBillingPortal(membership.workspaceId);
  if (!result.ok) return { status: "error", code: result.code };
  redirect(result.url);
}

/** After a checkout: true once the payment company confirms the plan. */
export async function checkPaymentAction(): Promise<boolean> {
  const { membership } = await requireMember();
  return refreshSubscription(membership.workspaceId);
}
