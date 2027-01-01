export const PLAN_IDS = ["basic", "pro", "max"] as const;
export type PlanId = (typeof PLAN_IDS)[number];

/**
 * What a workspace gets. "unlimited" is a licensed server with plans switched
 * off: nothing is locked. "personal" is a copy without a licence (ADR 0005):
 * everything in Basic and no paid extra, whatever is stored.
 */
export type EffectivePlan = PlanId | "unlimited" | "personal";

export const SUBSCRIPTION_STATUSES = [
  "active",
  "trialing",
  "past_due",
  "canceled",
  "incomplete",
] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

/**
 * The storage each plan starts with, until an admin changes it under Admin,
 * Plans (domain/plan-settings.ts). Sending pace and daily caps are not here on
 * purpose: they never depend on the plan (CLAUDE.md §2 rule 6).
 */
export const DEFAULT_PLAN_STORAGE_MB: Record<PlanId, number> = {
  basic: 1024,
  pro: 10 * 1024,
  max: 50 * 1024,
};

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
  plansEnabled: boolean;
  /** A copy without a licence; it wins over everything else. */
  personalCopy?: boolean;
  subscription: PlanSubscription | null;
  grant: PlanGrant | null;
  now: Date;
}

export type PlanSource = "paid" | "given" | "basic" | "unlimited" | "personal";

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
  plansEnabled,
  personalCopy = false,
  subscription,
  grant,
  now,
}: PlanInputs): PlanStanding {
  // Stored grants and subscriptions are kept, so a licence brings them back.
  if (personalCopy) return { plan: "personal", source: "personal" };
  if (!plansEnabled) return { plan: "unlimited", source: "unlimited" };
  const paid = paidPlan(subscription, now);
  const given = grant && !grantHasEnded(grant, now) ? grant.plan : null;
  if (given && (!paid || planRank(given) > planRank(paid))) return { plan: given, source: "given" };
  return paid ? { plan: paid, source: "paid" } : { plan: "basic", source: "basic" };
}

export function resolvePlan(input: PlanInputs): EffectivePlan {
  return planStanding(input).plan;
}

/**
 * What a paid plan gives besides storage (plan-settings.ts). To add one: name
 * it here, say which plans have it, check it with `includesBenefit` on the
 * server, and write its line under "plans.benefits" in the messages. The plan
 * cards then list it. Nothing that is free today may become one.
 */
export const PLAN_BENEFITS = [
  "ownLook",
  "pageStyle",
  "pageWords",
  "pageVersions",
  "catalog",
  "emailButtons",
  "ownAddress",
  "sentToYou",
  "privatePools",
] as const;
export type PlanBenefit = (typeof PLAN_BENEFITS)[number];

/** The lowest plan with each benefit. A higher plan never gives less. */
const BENEFIT_FROM: Record<PlanBenefit, GivenPlanId> = {
  ownLook: "pro",
  // A heading font and a background picture (domain/listening-style.ts).
  pageStyle: "pro",
  // The page's own words, renamed by the artist (domain/page-words.ts).
  pageWords: "pro",
  // Other words for DJs, labels, producers and press, as many on Pro as on Max
  // (domain/page-versions.ts).
  pageVersions: "pro",
  // One private catalog page per contact (domain/catalog.ts).
  catalog: "pro",
  // Emails with an HTML part whose links are buttons (domain/email-buttons.ts).
  emailButtons: "pro",
  // The name in the address of the artist page (ADR-0010). Every plan has the page.
  ownAddress: "pro",
  // The promos that came to one's own address, in one list (ADR-0011).
  sentToYou: "pro",
  // Making private pools, as many as domain/private-pool.ts says. Joining one is free (ADR-0012).
  privatePools: "pro",
};

export const lowestPlanWith = (benefit: PlanBenefit): GivenPlanId => BENEFIT_FROM[benefit];

export function includesBenefit(plan: EffectivePlan, benefit: PlanBenefit): boolean {
  if (plan === "personal") return false;
  return plan === "unlimited" || planRank(plan) >= planRank(BENEFIT_FROM[benefit]);
}

export function benefitsOf(plan: PlanId): PlanBenefit[] {
  return PLAN_BENEFITS.filter((benefit) => includesBenefit(plan, benefit));
}

/** The parts of LinkTrack that a server has for every artist only when it is told to. */
export interface OpenToArtists {
  artistPages: boolean;
  sentToYou: boolean;
  privatePools: boolean;
}

/** What a plan's card says it gives: only what this server has for artists. */
export function listedBenefits(plan: PlanId, has: OpenToArtists): PlanBenefit[] {
  return benefitsOf(plan).filter(
    (benefit) =>
      (benefit !== "ownAddress" || has.artistPages) &&
      (benefit !== "sentToYou" || has.sentToYou) &&
      (benefit !== "privatePools" || has.privatePools),
  );
}
