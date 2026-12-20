import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { BillingEvent, ReportedSubscription } from "../domain/billing";
import type { SubscriptionStatus } from "../domain/plans";
import type { WebhookHeaders } from "./types";

/** Polar signs each attempt anew, so an older message is a replay. */
const MAX_AGE_MS = 5 * 60_000;

/**
 * Standard Webhooks (standardwebhooks.com): HMAC-SHA256 over
 * `id.timestamp.body`, with the base64 part of the `whsec_` secret as the key.
 * The header can hold several signatures while a secret is being replaced.
 */
export function isSignedBy(
  body: string,
  { id, timestamp, signature }: WebhookHeaders,
  secret: string,
  now: Date,
): boolean {
  if (!id || !timestamp || !signature || !/^\d{1,12}$/.test(timestamp)) return false;
  if (Math.abs(now.getTime() - Number(timestamp) * 1000) > MAX_AGE_MS) return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  if (key.length === 0) return false;
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest();
  return signature.split(" ").some((part) => {
    const [version, value] = part.split(",");
    if (version !== "v1" || !value) return false;
    const given = Buffer.from(value, "base64");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

const STATUSES: Record<string, SubscriptionStatus> = {
  active: "active",
  trialing: "trialing",
  past_due: "past_due",
  incomplete: "incomplete",
  incomplete_expired: "canceled",
  canceled: "canceled",
  // Polar gave up on the card, or the artist paused: nobody is paying.
  unpaid: "canceled",
  paused: "canceled",
};

const timestamp = z.iso.datetime({ offset: true }).transform((value) => new Date(value));

/** The same fields in a webhook and in the customer state. */
export const polarSubscriptionSchema = z.object({
  id: z.string().min(1).max(100),
  product_id: z.string().min(1).max(100),
  // A status added later must not hand out or take away a plan by guesswork.
  status: z.string().refine((value) => value in STATUSES),
  current_period_end: timestamp,
  cancel_at_period_end: z.boolean(),
});

export function toReported(
  subscription: z.infer<typeof polarSubscriptionSchema>,
  customerId: string,
): ReportedSubscription {
  return {
    customerId,
    subscriptionId: subscription.id,
    productId: subscription.product_id,
    status: STATUSES[subscription.status] ?? "incomplete",
    currentPeriodEnd: subscription.current_period_end,
    cancelAtPeriodEnd: subscription.cancel_at_period_end,
  };
}

const customerSchema = z.object({
  id: z.string().min(1).max(100),
  // Set to the workspace id at checkout. Anything else is not a LinkTrack buyer.
  external_id: z.uuid().nullish().catch(null),
});

const envelopeSchema = z.object({ type: z.string().max(100), timestamp, data: z.unknown() });
const subscriptionDataSchema = polarSubscriptionSchema.extend({ customer: customerSchema });
const orderDataSchema = z.object({
  total_amount: z.number().int(),
  // Without the tax, which is a number of its own.
  refunded_amount: z.number().int(),
  refunded_tax_amount: z.number().int(),
  status: z.string(),
  currency: z.string().regex(/^[a-zA-Z]{3}$/),
  customer: customerSchema,
});

export function parsePolarEvent(eventId: string, body: string): BillingEvent | "unreadable" {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return "unreadable";
  }
  const envelope = envelopeSchema.safeParse(json);
  if (!envelope.success) return "unreadable";
  const { type, data } = envelope.data;
  const base = { eventId, type, occurredAt: envelope.data.timestamp };

  if (type.startsWith("subscription.")) {
    const parsed = subscriptionDataSchema.safeParse(data);
    if (!parsed.success) return "unreadable";
    const { customer, ...subscription } = parsed.data;
    return {
      ...base,
      kind: "subscription",
      workspaceId: customer.external_id ?? null,
      subscription: toReported(subscription, customer.id),
    };
  }
  if (type === "order.paid" || type === "order.refunded") {
    const parsed = orderDataSchema.safeParse(data);
    if (!parsed.success) return "unreadable";
    const { customer, currency, ...order } = parsed.data;
    const isRefund = type === "order.refunded";
    return {
      ...base,
      kind: "payment",
      workspaceId: customer.external_id ?? null,
      amountMinor: isRefund
        ? order.refunded_amount + order.refunded_tax_amount
        : order.total_amount,
      currency: currency.toUpperCase(),
      status: !isRefund
        ? "paid"
        : order.status === "partially_refunded"
          ? "partially_refunded"
          : "refunded",
    };
  }
  return { ...base, kind: "other" };
}
