import "server-only";
import { env } from "@/lib/env";
import { entitlementsFor, resolvePlan, type EffectivePlan } from "@/server/domain/plans";
import { storageLimitBytes } from "@/server/domain/storage-limit";
import { getPlanInputs } from "@/server/repositories/billing";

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
