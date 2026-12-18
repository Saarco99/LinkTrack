export const PLAN_IDS = ["basic", "pro", "max"] as const;
export type PlanId = (typeof PLAN_IDS)[number];

/** What a workspace gets. "unlimited" is a server without billing: nothing is locked. */
export type EffectivePlan = PlanId | "unlimited";

export const SUBSCRIPTION_STATUSES = [
  "active",
  "trialing",
  "past_due",
  "canceled",
  "incomplete",
] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export interface Entitlements {
  /** Null: the plan sets no limit, so the server's own STORAGE_LIMIT_MB applies. */
  storageMb: number | null;
  listCreditsPerMonth: number;
  customBranding: boolean;
  teamSeats: number;
}

/**
 * Plan limits are code, not settings, so a change is reviewed and the same on
 * every server (plans design §6.4). Sending pace and daily caps are not here
 * on purpose: they never depend on the plan (CLAUDE.md §2 rule 6).
 */
const ENTITLEMENTS: Record<EffectivePlan, Entitlements> = {
  basic: { storageMb: 1024, listCreditsPerMonth: 0, customBranding: false, teamSeats: 1 },
  pro: { storageMb: 10 * 1024, listCreditsPerMonth: 1, customBranding: true, teamSeats: 1 },
  max: { storageMb: 50 * 1024, listCreditsPerMonth: 3, customBranding: true, teamSeats: 3 },
  unlimited: {
    storageMb: null,
    listCreditsPerMonth: Number.MAX_SAFE_INTEGER,
    customBranding: true,
    teamSeats: Number.MAX_SAFE_INTEGER,
  },
};

export function entitlementsFor(plan: EffectivePlan): Entitlements {
  return ENTITLEMENTS[plan];
}

export function planRank(plan: PlanId): number {
  return PLAN_IDS.indexOf(plan);
}

/** A failed card payment keeps the plan this long after the paid period ends. */
export const PAST_DUE_GRACE_DAYS = 7;
const DAY_MS = 86_400_000;

export interface PlanSubscription {
  plan: PlanId;
  status: SubscriptionStatus;
  currentPeriodEnd: Date;
}

export interface PlanGrant {
  plan: PlanId;
  /** Null: no end date. */
  endsAt: Date | null;
}

/** The plans an admin can give; Basic is what everyone has anyway. */
export const GIVEN_PLAN_IDS = ["pro", "max"] as const;
export type GivenPlanId = (typeof GIVEN_PLAN_IDS)[number];

/** The end date for a plan given through this day (YYYY-MM-DD), in UTC. */
export function planEndOfDay(day: string): Date {
  return new Date(`${day}T23:59:59.999Z`);
}

export interface PlanInputs {
  billingEnabled: boolean;
  subscription: PlanSubscription | null;
  grant: PlanGrant | null;
  now: Date;
}

export type PlanSource = "paid" | "given" | "basic" | "unlimited";

export interface PlanStanding {
  plan: EffectivePlan;
  source: PlanSource;
}

function paidPlan(subscription: PlanSubscription | null, now: Date): PlanId | null {
  if (!subscription) return null;
  switch (subscription.status) {
    case "active":
    case "trialing":
      return subscription.plan;
    case "past_due": {
      const graceEnds = subscription.currentPeriodEnd.getTime() + PAST_DUE_GRACE_DAYS * DAY_MS;
      return now.getTime() < graceEnds ? subscription.plan : null;
    }
    case "canceled":
    case "incomplete":
      return null;
  }
}

export function grantHasEnded(grant: PlanGrant, now: Date): boolean {
  return grant.endsAt !== null && grant.endsAt.getTime() <= now.getTime();
}

/** The workspace's plan and where it came from; the higher of a paid and a given plan wins. */
export function planStanding({
  billingEnabled,
  subscription,
  grant,
  now,
}: PlanInputs): PlanStanding {
  if (!billingEnabled) return { plan: "unlimited", source: "unlimited" };
  const paid = paidPlan(subscription, now);
  const given = grant && !grantHasEnded(grant, now) ? grant.plan : null;
  if (given && (!paid || planRank(given) > planRank(paid))) return { plan: given, source: "given" };
  return paid ? { plan: paid, source: "paid" } : { plan: "basic", source: "basic" };
}

export function resolvePlan(input: PlanInputs): EffectivePlan {
  return planStanding(input).plan;
}
