import "server-only";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { db } from "@/server/db/client";
import { workspace, workspacePlanGrant, workspaceSubscription } from "@/server/db/schema";
import type { PlanGrant, PlanId, PlanInputs } from "@/server/domain/plans";
import type { Executor } from "./messages";

export type StoredPlanInputs = Pick<PlanInputs, "subscription" | "grant">;

/** What decides each workspace's plan. Every id asked for is in the result. */
export async function listPlanInputs(
  workspaceIds: readonly string[],
): Promise<Map<string, StoredPlanInputs>> {
  const result = new Map<string, StoredPlanInputs>(
    workspaceIds.map((id) => [id, { subscription: null, grant: null }]),
  );
  if (workspaceIds.length === 0) return result;
  const ids = [...workspaceIds];
  const [subscriptions, grants] = await Promise.all([
    db()
      .select({
        workspaceId: workspaceSubscription.workspaceId,
        plan: workspaceSubscription.plan,
        status: workspaceSubscription.status,
        currentPeriodEnd: workspaceSubscription.currentPeriodEnd,
      })
      .from(workspaceSubscription)
      .where(inArray(workspaceSubscription.workspaceId, ids)),
    db()
      .select({
        workspaceId: workspacePlanGrant.workspaceId,
        plan: workspacePlanGrant.plan,
        endsAt: workspacePlanGrant.endsAt,
      })
      .from(workspacePlanGrant)
      .where(
        and(inArray(workspacePlanGrant.workspaceId, ids), isNull(workspacePlanGrant.revokedAt)),
      ),
  ]);
  for (const { workspaceId, ...subscription } of subscriptions) {
    const inputs = result.get(workspaceId);
    if (inputs) inputs.subscription = subscription;
  }
  for (const { workspaceId, ...grant } of grants) {
    const inputs = result.get(workspaceId);
    if (inputs) inputs.grant = grant;
  }
  return result;
}

export async function getPlanInputs(workspaceId: string): Promise<StoredPlanInputs> {
  const inputs = await listPlanInputs([workspaceId]);
  return inputs.get(workspaceId) ?? { subscription: null, grant: null };
}

export interface ActiveGrant extends PlanGrant {
  note: string;
}

/** The plan the admin gave this workspace and has not taken back; its end date may have passed. */
export async function activeGrant(workspaceId: string): Promise<ActiveGrant | null> {
  const [row] = await db()
    .select({
      plan: workspacePlanGrant.plan,
      endsAt: workspacePlanGrant.endsAt,
      note: workspacePlanGrant.note,
    })
    .from(workspacePlanGrant)
    .where(
      and(eq(workspacePlanGrant.workspaceId, workspaceId), isNull(workspacePlanGrant.revokedAt)),
    );
  return row ?? null;
}

/** Gives a plan in place of any earlier given one. False when the workspace is gone. */
export async function grantPlan(
  input: {
    workspaceId: string;
    plan: PlanId;
    endsAt: Date | null;
    note: string;
    grantedBy: string | null;
  },
  executor: Executor = db(),
): Promise<boolean> {
  return executor.transaction(async (tx) => {
    // One at a time per workspace, so two admins at once cannot leave two current plans.
    const [owner] = await tx
      .select({ id: workspace.id })
      .from(workspace)
      .where(eq(workspace.id, input.workspaceId))
      .for("update");
    if (!owner) return false;
    await revokeGrant(input.workspaceId, tx);
    await tx.insert(workspacePlanGrant).values(input);
    return true;
  });
}

/** Takes the given plan back. Null when there was none. */
export async function revokeGrant(
  workspaceId: string,
  executor: Executor = db(),
): Promise<PlanGrant | null> {
  const [row] = await executor
    .update(workspacePlanGrant)
    .set({ revokedAt: new Date() })
    .where(
      and(eq(workspacePlanGrant.workspaceId, workspaceId), isNull(workspacePlanGrant.revokedAt)),
    )
    .returning({ plan: workspacePlanGrant.plan, endsAt: workspacePlanGrant.endsAt });
  return row ?? null;
}
