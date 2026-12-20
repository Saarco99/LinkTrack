import "server-only";
import { env } from "@/lib/env";
import {
  countOverLimit,
  DEFAULT_PLAN_CATALOG,
  type PlanCatalog,
} from "@/server/domain/plan-settings";
import {
  includesBenefit,
  PLAN_IDS,
  planStanding,
  resolvePlan,
  type EffectivePlan,
  type PlanBenefit,
  type PlanGrant,
  type PlanId,
  type PlanStanding,
} from "@/server/domain/plans";
import { storageLimitBytes } from "@/server/domain/storage-limit";
import { getPlanInputs, listPlanInputs } from "@/server/repositories/billing";
import { loadPlanCatalog } from "@/server/repositories/plan-settings";
import { listWorkspacesAbove } from "@/server/repositories/storage-usage";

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

/** Whether the workspace's plan gives this now. Always yes with plans off. */
export async function hasBenefit(
  workspaceId: string,
  benefit: PlanBenefit,
  now?: Date,
  plansOn?: boolean,
): Promise<boolean> {
  return includesBenefit(await effectivePlan(workspaceId, now, plansOn), benefit);
}

/**
 * What the plans are called, cost and give, as an admin set them. It is read
 * for every request, so a change counts at once. With plans off it is always
 * the defaults in the code, so such a server never changes.
 */
export async function planCatalog(plansOn: boolean = plansEnabled()): Promise<PlanCatalog> {
  return plansOn ? (await loadPlanCatalog()).catalog : DEFAULT_PLAN_CATALOG;
}

/** In bytes; null means no limit. Without plans it is the server's STORAGE_LIMIT_MB. */
export function planStorageLimit(plan: EffectivePlan, { plans }: PlanCatalog): number | null {
  return storageLimitBytes(plan === "unlimited" ? env().STORAGE_LIMIT_MB : plans[plan].storageMb);
}

/**
 * How many workspaces would store more than these limits allow, per plan they
 * are on. Counted as if plans were on, so an admin can prepare before that.
 */
export async function workspacesOverLimit(
  catalog: PlanCatalog,
  now: Date = new Date(),
): Promise<Record<PlanId, number>> {
  const limits = PLAN_IDS.map((plan) => planStorageLimit(plan, catalog) ?? Infinity);
  const large = await listWorkspacesAbove(Math.min(...limits));
  const inputs = await listPlanInputs(large.map((workspace) => workspace.workspaceId));
  return countOverLimit(
    large.flatMap(({ workspaceId, usedBytes }) => {
      const stored = inputs.get(workspaceId);
      if (!stored) return [];
      const plan = resolvePlan({ ...stored, plansEnabled: true, now });
      return plan === "unlimited" ? [] : [{ plan, usedBytes }];
    }),
    catalog,
  );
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
  const [inputs, catalog] = await Promise.all([listPlanInputs(workspaceIds), planCatalog(plansOn)]);
  return new Map(
    [...inputs].map(([workspaceId, stored]) => {
      const standing = planStanding({ ...stored, plansEnabled: plansOn, now });
      return [
        workspaceId,
        {
          ...standing,
          grant: stored.grant,
          storageLimitBytes: planStorageLimit(standing.plan, catalog),
        },
      ];
    }),
  );
}

export async function workspacePlan(workspaceId: string): Promise<WorkspacePlan> {
  const plan = (await listWorkspacePlans([workspaceId])).get(workspaceId);
  if (!plan) throw new Error("no plan for a workspace that was asked for");
  return plan;
}
