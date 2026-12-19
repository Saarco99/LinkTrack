import "server-only";
import { env } from "@/lib/env";
import {
  entitlementsFor,
  planStanding,
  resolvePlan,
  type EffectivePlan,
  type PlanGrant,
  type PlanStanding,
} from "@/server/domain/plans";
import { storageLimitBytes } from "@/server/domain/storage-limit";
import { getPlanInputs, listPlanInputs } from "@/server/repositories/billing";

/**
 * Whether plans count on this server (PLANS_ENABLED). Off, as on a self-hosted
 * copy, nothing is locked and no plan has an effect. This is apart from taking
 * payments, which LinkTrack cannot do yet.
 */
export function plansEnabled(): boolean {
  return env().PLANS_ENABLED;
}

export async function effectivePlan(
  workspaceId: string,
  now: Date = new Date(),
  plansOn: boolean = plansEnabled(),
): Promise<EffectivePlan> {
  return resolvePlan({ ...(await getPlanInputs(workspaceId)), plansEnabled: plansOn, now });
}

/** In bytes; null means no limit. Without plans it is the server's STORAGE_LIMIT_MB. */
export function planStorageLimit(plan: EffectivePlan): number | null {
  return storageLimitBytes(entitlementsFor(plan).storageMb ?? env().STORAGE_LIMIT_MB);
}

export interface WorkspacePlan extends PlanStanding {
  /** The admin-given plan on record, even when it has ended or has no effect. */
  grant: PlanGrant | null;
  storageLimitBytes: number | null;
}

/** Several workspaces' plans at once, for the admin users list. */
export async function listWorkspacePlans(
  workspaceIds: readonly string[],
  now: Date = new Date(),
  plansOn: boolean = plansEnabled(),
): Promise<Map<string, WorkspacePlan>> {
  const inputs = await listPlanInputs(workspaceIds);
  return new Map(
    [...inputs].map(([workspaceId, stored]) => {
      const standing = planStanding({ ...stored, plansEnabled: plansOn, now });
      return [
        workspaceId,
        { ...standing, grant: stored.grant, storageLimitBytes: planStorageLimit(standing.plan) },
      ];
    }),
  );
}

export async function workspacePlan(workspaceId: string): Promise<WorkspacePlan> {
  const plan = (await listWorkspacePlans([workspaceId])).get(workspaceId);
  if (!plan) throw new Error("no plan for a workspace that was asked for");
  return plan;
}
