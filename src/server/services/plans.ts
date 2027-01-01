import "server-only";
import { env } from "@/lib/env";
import {
  countOverLimit,
  DEFAULT_PLAN_CATALOG,
  shownPlans,
  type PlanCatalog,
  type ShownPlan,
} from "@/server/domain/plan-settings";
import {
  includesBenefit,
  PLAN_IDS,
  planStanding,
  resolvePlan,
  type EffectivePlan,
  type OpenToArtists,
  type PlanBenefit,
  type PlanGrant,
  type PlanId,
  type PlanStanding,
} from "@/server/domain/plans";
import { storageLimitBytes } from "@/server/domain/storage-limit";
import { getPlanInputs, listPlanInputs } from "@/server/repositories/billing";
import { loadPlanCatalog } from "@/server/repositories/plan-settings";
import { listWorkspacesAbove } from "@/server/repositories/storage-usage";
import { isPersonalCopy, licensedFeature } from "./licence";

/**
 * Whether plans count on this server: PLANS_ENABLED on a copy whose licence
 * allows plans (ADR 0005). Off on a licensed copy, nothing is locked; on a
 * personal copy, PLANS_ENABLED and Polar are ignored and every plans screen is
 * hidden.
 */
export function plansEnabled(): boolean {
  return env().PLANS_ENABLED && licensedFeature("plans");
}

export async function effectivePlan(
  workspaceId: string,
  now: Date = new Date(),
  plansOn: boolean = plansEnabled(),
): Promise<EffectivePlan> {
  return resolvePlan({
    ...(await getPlanInputs(workspaceId)),
    plansEnabled: plansOn,
    personalCopy: isPersonalCopy(now),
    now,
  });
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

/** What artists can have on this server now. A plan's card promises nothing else. */
export const openToArtists = (): OpenToArtists => ({
  artistPages: env().ARTIST_PAGES === "open",
  privatePools: env().PRIVATE_POOLS === "open",
  sentToYou: env().SENT_TO_YOU === "open",
});

/** The plans as their cards show them. */
export const listedPlans = (catalog: PlanCatalog): ShownPlan[] =>
  shownPlans(catalog, openToArtists());

/** In bytes; null means no limit. Without plans it is the server's STORAGE_LIMIT_MB. */
export function planStorageLimit(plan: EffectivePlan, { plans }: PlanCatalog): number | null {
  return storageLimitBytes(
    plan === "unlimited" || plan === "personal" ? env().STORAGE_LIMIT_MB : plans[plan].storageMb,
  );
}

/**
 * How many workspaces would store more than these limits allow, per plan they
 * are on. Counted as if plans were on, so an admin can prepare before that,
 * but never on a personal copy, where every workspace has Basic.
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
      const plan = resolvePlan({
        ...stored,
        plansEnabled: true,
        personalCopy: isPersonalCopy(now),
        now,
      });
      return plan === "unlimited" || plan === "personal" ? [] : [{ plan, usedBytes }];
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
      const standing = planStanding({
        ...stored,
        plansEnabled: plansOn,
        personalCopy: isPersonalCopy(now),
        now,
      });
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
