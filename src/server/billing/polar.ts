import { z } from "zod";
import { logger } from "@/lib/logger";
import type { BillingEvent } from "../domain/billing";
import { isSignedBy, parsePolarEvent, polarSubscriptionSchema, toReported } from "./polar-webhook";
import type { BillingFailure, BillingProvider, BillingResult } from "./types";

/**
 * Polar keeps a version for about nine months and then answers 404 to it, so
 * this needs a look every half year (docs/PROJECT_CONTEXT.md §3.7). 2026-10
 * stops working in April 2027.
 */
export const POLAR_API_VERSION = "2026-10";

const API_URLS = { live: "https://api.polar.sh", sandbox: "https://sandbox-api.polar.sh" };
const TIMEOUT_MS = 15_000;

/** "subscription.updated" comes with every change, so the finer ones are not needed. */
export const POLAR_EVENTS = [
  "subscription.created",
  "subscription.updated",
  "order.paid",
  "order.refunded",
] as const;

const log = logger.child({ component: "billing" });

const savedSchema = z.object({ id: z.string().min(1).max(100) });
const webhookSchema = savedSchema.extend({ secret: z.string().min(16) });
const checkoutSchema = z.object({ url: z.url({ protocol: /^https?$/ }) });
const portalSchema = z.object({ customer_portal_url: z.url({ protocol: /^https?$/ }) });
const stateSchema = z.object({
  id: z.string().min(1).max(100),
  active_subscriptions: z.array(polarSubscriptionSchema),
});

function failureOf(status: number): BillingFailure {
  if (status === 401 || status === 403) return "not_allowed";
  if (status === 404) return "not_found";
  return status === 429 || status >= 500 ? "unreachable" : "refused";
}

export interface PolarOptions {
  accessToken: string;
  sandbox: boolean;
  /** Tests only: a fake Polar on this machine. */
  apiUrl?: string;
  fetch?: typeof fetch;
}

/** Talks to Polar (polar.sh), which is the legal seller and handles sales tax. */
export function polarProvider({
  accessToken,
  sandbox,
  apiUrl = sandbox ? API_URLS.sandbox : API_URLS.live,
  fetch: request = fetch,
}: PolarOptions): BillingProvider {
  async function call<T>(
    what: string,
    method: "GET" | "POST" | "PATCH",
    path: string,
    schema: z.ZodType<T>,
    body?: object,
  ): Promise<BillingResult<T>> {
    const failed = (code: BillingFailure, status?: number) => {
      // The step and the status only: an answer can repeat the buyer's email.
      log.warn("payment company did not do this step", { what, code, status });
      return { ok: false, code } as const;
    };
    try {
      const response = await request(new URL(path, apiUrl), {
        method,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Polar-Version": POLAR_API_VERSION,
          Accept: "application/json",
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) return failed(failureOf(response.status), response.status);
      const parsed = schema.safeParse(await response.json());
      return parsed.success ? { ok: true, value: parsed.data } : failed("refused", response.status);
    } catch {
      return failed("unreachable");
    }
  }

  const id = (value: string) => encodeURIComponent(value);

  return {
    name: sandbox ? "polar-sandbox" : "polar",
    sandbox,

    async saveProduct(productId, { plan, interval, name, description, amountMinor, currency }) {
      const product = {
        name,
        description,
        prices: [
          {
            amount_type: "fixed",
            price_amount: amountMinor,
            price_currency: currency.toLowerCase(),
          },
        ],
        metadata: { linktrack_plan: plan, linktrack_interval: interval },
      };
      if (productId) {
        // A price that is not in the list goes off sale; who pays it already keeps it.
        const updated = await call(
          "update product",
          "PATCH",
          `/v1/products/${id(productId)}`,
          savedSchema,
          { ...product, is_archived: false },
        );
        if (updated.ok) return { ok: true, value: updated.value.id };
        if (updated.code !== "not_found") return updated;
      }
      const created = await call("create product", "POST", "/v1/products/", savedSchema, {
        ...product,
        recurring_interval: interval === "monthly" ? "month" : "year",
      });
      return created.ok ? { ok: true, value: created.value.id } : created;
    },

    async retireProduct(productId) {
      const retired = await call(
        "archive product",
        "PATCH",
        `/v1/products/${id(productId)}`,
        savedSchema,
        { is_archived: true },
      );
      // Gone already is as good as archived.
      return retired.ok || retired.code === "not_found" ? { ok: true, value: null } : retired;
    },

    async saveWebhook(webhookId, url) {
      const endpoint = { url, format: "raw", events: POLAR_EVENTS, api_version: POLAR_API_VERSION };
      if (webhookId) {
        const updated = await call(
          "update webhook",
          "PATCH",
          `/v1/webhooks/endpoints/${id(webhookId)}`,
          savedSchema,
          // Polar switches an endpoint off after ten failed messages in a row.
          { ...endpoint, enabled: true },
        );
        if (updated.ok) return { ok: true, value: { id: updated.value.id, secret: null } };
        if (updated.code !== "not_found") return updated;
      }
      return call("create webhook", "POST", "/v1/webhooks/endpoints", webhookSchema, endpoint);
    },

    async createCheckout({ workspaceId, email, productId, successUrl, returnUrl }) {
      const checkout = await call("create checkout", "POST", "/v1/checkouts/", checkoutSchema, {
        products: [productId],
        external_customer_id: workspaceId,
        customer_email: email,
        success_url: successUrl,
        return_url: returnUrl,
      });
      return checkout.ok ? { ok: true, value: checkout.value.url } : checkout;
    },

    async createPortal(workspaceId, returnUrl) {
      const session = await call(
        "create portal session",
        "POST",
        "/v1/customer-sessions/",
        portalSchema,
        { external_customer_id: workspaceId, return_url: returnUrl },
      );
      return session.ok ? { ok: true, value: session.value.customer_portal_url } : session;
    },

    async currentSubscription(workspaceId) {
      const state = await call(
        "read customer",
        "GET",
        `/v1/customers/external/${id(workspaceId)}/state`,
        stateSchema,
      );
      if (!state.ok) return state.code === "not_found" ? { ok: true, value: null } : state;
      const [subscription] = state.value.active_subscriptions;
      return {
        ok: true,
        value: subscription ? toReported(subscription, state.value.id) : null,
      };
    },

    async cancelAtPeriodEnd(subscriptionId) {
      const canceled = await call(
        "cancel subscription",
        "PATCH",
        `/v1/subscriptions/${id(subscriptionId)}`,
        savedSchema,
        { cancel_at_period_end: true },
      );
      return canceled.ok ? { ok: true, value: null } : canceled;
    },

    readWebhook(body, headers, secret, now = new Date()): BillingEvent | null | "unreadable" {
      if (!headers.id || !isSignedBy(body, headers, secret, now)) return null;
      return parsePolarEvent(headers.id, body);
    },
  };
}
