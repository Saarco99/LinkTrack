"use server";

import { refresh } from "next/cache";
import { requireAdmin } from "@/server/auth/admin";
import { connectBilling, type ConnectBillingResult } from "@/server/services/billing";
import { ownPlanText } from "@/server/services/plan-names";

export type ConnectState =
  | { status: "idle" | "done" }
  | { status: "error"; code: Extract<ConnectBillingResult, { ok: false }>["code"] };

/** Sends the saved plans and prices to the payment company. */
export async function connectBillingAction(): Promise<ConnectState> {
  const { user } = await requireAdmin();
  const result = await connectBilling({ actorUserId: user.id, ownText: await ownPlanText() });
  refresh();
  return result.ok ? { status: "done" } : { status: "error", code: result.code };
}
