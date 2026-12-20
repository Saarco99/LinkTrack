import type { PricedPlanId } from "./plan-settings";
import type { PlanId, SubscriptionStatus } from "./plans";

export const BILLING_INTERVALS = ["monthly", "yearly"] as const;
export type BillingInterval = (typeof BILLING_INTERVALS)[number];

/** The payment company's id for each thing that can be bought. Null: not for sale. */
export type BillingProducts = Record<PricedPlanId, Record<BillingInterval, string | null>>;

export const NO_PRODUCTS: BillingProducts = {
  pro: { monthly: null, yearly: null },
  max: { monthly: null, yearly: null },
};

/** Which plan a product stands for, or null for one LinkTrack does not know. */
export function planOfProduct(products: BillingProducts, productId: string): PricedPlanId | null {
  for (const plan of ["pro", "max"] as const) {
    if (BILLING_INTERVALS.some((interval) => products[plan][interval] === productId)) return plan;
  }
  return null;
}

/** A subscription as the payment company reports it. */
export interface ReportedSubscription {
  customerId: string;
  subscriptionId: string;
  productId: string;
  status: SubscriptionStatus;
  currentPeriodEnd: Date;
  cancelAtPeriodEnd: boolean;
}

interface EventBase {
  eventId: string;
  type: string;
  occurredAt: Date;
}

export type BillingEvent =
  | (EventBase & {
      kind: "subscription";
      workspaceId: string | null;
      subscription: ReportedSubscription;
    })
  | (EventBase & {
      kind: "payment";
      workspaceId: string | null;
      amountMinor: number;
      currency: string;
      status: "paid" | "refunded" | "partially_refunded";
    })
  | (EventBase & { kind: "other" });

export interface StoredSubscription {
  plan: PlanId;
  provider: string;
  providerCustomerId: string;
  providerSubscriptionId: string;
  status: SubscriptionStatus;
  currentPeriodEnd: Date;
  cancelAtPeriodEnd: boolean;
  providerUpdatedAt: Date;
}

/** Still being paid for, or about to be: such a workspace must not buy a second one. */
export function isLiveStatus(status: SubscriptionStatus): boolean {
  return status === "active" || status === "trialing" || status === "past_due";
}

/**
 * Whether a report replaces what is stored. Reports can arrive twice, late and
 * out of order, so the newest one wins. A workspace has one subscription here:
 * the end of an old one must not take away a newer one that is being paid for.
 */
export function replacesStored(
  stored: StoredSubscription | null,
  incoming: {
    provider: string;
    subscriptionId: string;
    status: SubscriptionStatus;
    occurredAt: Date;
  },
): boolean {
  if (!stored || stored.provider !== incoming.provider) return true;
  if (stored.providerSubscriptionId === incoming.subscriptionId) {
    return incoming.occurredAt.getTime() >= stored.providerUpdatedAt.getTime();
  }
  if (!isLiveStatus(stored.status)) return true;
  return (
    isLiveStatus(incoming.status) &&
    incoming.occurredAt.getTime() >= stored.providerUpdatedAt.getTime()
  );
}

/** What still keeps the site from selling plans, in the order an admin solves it. */
export const BILLING_BLOCKERS = [
  "no_key",
  "plans_off",
  "prices_hidden",
  "legal_missing",
  "not_connected",
] as const;
export type BillingBlocker = (typeof BILLING_BLOCKERS)[number];

export function billingBlockers(state: {
  hasKey: boolean;
  plansEnabled: boolean;
  pricesShown: boolean;
  legalPublished: boolean;
  /** The payment company has the current plans, prices and web address. */
  connected: boolean;
}): BillingBlocker[] {
  const open: Record<BillingBlocker, boolean> = {
    no_key: !state.hasKey,
    plans_off: !state.plansEnabled,
    prices_hidden: !state.pricesShown,
    legal_missing: !state.legalPublished,
    not_connected: !state.connected,
  };
  return BILLING_BLOCKERS.filter((blocker) => open[blocker]);
}
