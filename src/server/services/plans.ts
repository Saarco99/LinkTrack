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
 * Whether this server sells plans. LinkTrack cannot take payments yet, so it
 * is off everywhere: nothing is locked and no plan has an effect.
 */
export function billingEnabled(): boolean {
  return false;
}

export async function effectivePlan(
  workspaceId: string,
  now: Date = new Date(),
  billing: boolean = billingEnabled(),
): Promise<EffectivePlan> {
  return resolvePlan({ ...(await getPlanInputs(workspaceId)), billingEnabled: billing, now });
}

/** In bytes; null means no limit. Without billing it is the server's STORAGE_LIMIT_MB. */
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
  billing: boolean = billingEnabled(),
): Promise<Map<string, WorkspacePlan>> {
  const inputs = await listPlanInputs(workspaceIds);
  return new Map(
    [...inputs].map(([workspaceId, stored]) => {
      const standing = planStanding({ ...stored, billingEnabled: billing, now });
      return [
        workspaceId,
        { ...standing, grant: stored.grant, storageLimitBytes: planStorageLimit(standing.plan) },
      ];
    }),
  );
}
