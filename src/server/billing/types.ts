import type { BillingEvent, BillingInterval, ReportedSubscription } from "../domain/billing";
import type { PlanCurrency, PricedPlanId } from "../domain/plan-settings";

/** Never the company's own words: they could hold personal data and end up in a log. */
export type BillingFailure = "refused" | "not_allowed" | "not_found" | "unreachable";

export type BillingResult<T> = { ok: true; value: T } | { ok: false; code: BillingFailure };

export interface ProductInput {
  plan: PricedPlanId;
  interval: BillingInterval;
  name: string;
  description: string;
  amountMinor: number;
  currency: PlanCurrency;
}

export interface WebhookHeaders {
  id: string | null;
  timestamp: string | null;
  signature: string | null;
}

/**
 * A payment company. Like a channel adapter: nothing else in the app knows
 * which one it is, and card details never reach LinkTrack.
 */
export interface BillingProvider {
  /** Stored with each subscription. A test environment has its own name. */
  readonly name: string;
  readonly sandbox: boolean;
  /** Creates the product, or updates it when `productId` still exists. Returns its id. */
  saveProduct(productId: string | null, input: ProductInput): Promise<BillingResult<string>>;
  /** Takes a product off sale. People who already pay for it keep it. */
  retireProduct(productId: string): Promise<BillingResult<null>>;
  /** `secret` is null when the company keeps the one it gave before. */
  saveWebhook(
    webhookId: string | null,
    url: string,
  ): Promise<BillingResult<{ id: string; secret: string | null }>>;
  createCheckout(input: {
    workspaceId: string;
    email: string;
    productId: string;
    successUrl: string;
    returnUrl: string;
  }): Promise<BillingResult<string>>;
  /** Where a customer changes plan or card, cancels and finds invoices. */
  createPortal(workspaceId: string, returnUrl: string): Promise<BillingResult<string>>;
  /** What the workspace pays for right now, asked directly. */
  currentSubscription(workspaceId: string): Promise<BillingResult<ReportedSubscription | null>>;
  cancelAtPeriodEnd(subscriptionId: string): Promise<BillingResult<null>>;
  /** Null when the message was not signed by the company with this secret. */
  readWebhook(
    body: string,
    headers: WebhookHeaders,
    secret: string,
    now?: Date,
  ): BillingEvent | null | "unreadable";
}
