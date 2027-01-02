import "server-only";
import { sql } from "drizzle-orm";
import { getTranslations } from "next-intl/server";
import { byteSizeLabel } from "@/lib/byte-size";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { billingProvider } from "@/server/billing";
import type { BillingFailure, BillingProvider, WebhookHeaders } from "@/server/billing/types";
import { db } from "@/server/db/client";
import {
  BILLING_INTERVALS,
  billingBlockers,
  isLiveStatus,
  NO_PRODUCTS,
  planOfProduct,
  type BillingBlocker,
  type BillingEvent,
  type BillingInterval,
  type BillingProducts,
} from "@/server/domain/billing";
import { LEGAL_PAGE_SLUGS } from "@/server/domain/legal-pages";
import {
  PRICED_PLAN_IDS,
  type PlanCatalog,
  type PlanText,
  type PricedPlanId,
} from "@/server/domain/plan-settings";
import { listedBenefits } from "@/server/domain/plans";
import { privatePoolLimits } from "@/server/domain/private-pool";
import { recordAdminAudit } from "@/server/repositories/admin-audit";
import {
  deleteSandboxSubscriptions,
  getSubscription,
  loadBillingConnection,
  loadWebhookSecret,
  recordBillingEvent,
  saveBillingConnection,
  saveReportedSubscription,
  type BillingConnection,
} from "@/server/repositories/billing-connection";
import { publishedLegalSlugs } from "@/server/repositories/legal-pages";
import { loadPlanCatalog } from "@/server/repositories/plan-settings";
import { openToArtists, plansEnabled } from "./plans";

const log = logger.child({ component: "billing" });

export const BILLING_WEBHOOK_PATH = "/api/billing/webhook";
const webhookUrl = () => new URL(BILLING_WEBHOOK_PATH, env().APP_URL).href;
const planPageUrl = () => new URL("/settings/plan", env().APP_URL).href;

/** The company has these exact prices and knows where to send news about payments. */
function isCurrent(
  connection: BillingConnection | null,
  provider: BillingProvider,
  catalogVersion: number,
): connection is BillingConnection {
  return (
    connection !== null &&
    connection.provider === provider.name &&
    connection.catalogVersion === catalogVersion &&
    connection.hasSecret &&
    connection.webhookUrl === webhookUrl()
  );
}

export interface BillingStatus {
  blockers: BillingBlocker[];
  /** Test cards only: no real money moves. */
  sandbox: boolean;
  /** What can be bought now. Nothing while there is a blocker. */
  products: BillingProducts;
}

/** Whether plans can be bought, and what is missing when not. */
export async function billingStatus(
  provider: BillingProvider | null = billingProvider(),
  plansOn: boolean = plansEnabled(),
): Promise<BillingStatus> {
  const [{ catalog, version }, connection, legal] = await Promise.all([
    loadPlanCatalog(),
    loadBillingConnection(),
    publishedLegalSlugs(),
  ]);
  const current = provider !== null && isCurrent(connection, provider, version);
  const blockers = billingBlockers({
    hasKey: provider !== null,
    plansEnabled: plansOn,
    pricesShown: catalog.showPrices,
    legalPublished: LEGAL_PAGE_SLUGS.every((slug) => legal.includes(slug)),
    connected: current,
  });
  return {
    blockers,
    sandbox: provider?.sandbox ?? false,
    products: blockers.length === 0 && current ? connection.products : NO_PRODUCTS,
  };
}

const priceOf = (catalog: PlanCatalog, plan: PricedPlanId, interval: BillingInterval) =>
  interval === "monthly"
    ? catalog.plans[plan].monthlyPriceMinor
    : catalog.plans[plan].yearlyPriceMinor;

export type ConnectBillingResult =
  { ok: true } | { ok: false; code: BillingFailure | "no_key" | "prices_missing" | "busy" };

const CONNECT_LOCK = "billing_connection";

/**
 * Sends the plans and their prices to the payment company and tells it where to
 * report payments. Run again after a price or address change; it continues
 * where an earlier try stopped, so nothing is created twice.
 */
export async function connectBilling(
  input: { actorUserId: string; ownText: Record<PricedPlanId, PlanText> },
  provider: BillingProvider | null = billingProvider(),
): Promise<ConnectBillingResult> {
  if (!provider) return { ok: false, code: "no_key" };
  const [t, plans] = await Promise.all([getTranslations("planSettings"), getTranslations("plans")]);
  return db().transaction(async (tx): Promise<ConnectBillingResult> => {
    const lock = await tx.execute<{ locked: boolean }>(
      sql`select pg_try_advisory_xact_lock(hashtext(${CONNECT_LOCK})) as locked`,
    );
    if (!lock.rows[0]?.locked) return { ok: false, code: "busy" };

    const { catalog, version } = await loadPlanCatalog(tx);
    if (PRICED_PLAN_IDS.some((plan) => catalog.plans[plan].monthlyPriceMinor === null)) {
      return { ok: false, code: "prices_missing" };
    }
    const before = await loadBillingConnection(tx);
    const known = before?.provider === provider.name ? before : null;
    const products = structuredClone(known?.products ?? NO_PRODUCTS);
    const progress = {
      provider: provider.name,
      products,
      webhookId: known?.webhookId ?? null,
      webhookUrl: known?.webhookUrl ?? null,
      catalogVersion: null as number | null,
      updatedBy: input.actorUserId,
      // Another company, or the real one after the test one, has its own secret.
      ...(known ? {} : { webhookSecret: null as string | null }),
    };
    // Every way out saves what exists at the company by then, so the ids are never lost.
    const stop = async (code: BillingFailure): Promise<ConnectBillingResult> => {
      await saveBillingConnection(progress, tx);
      return { ok: false, code };
    };

    for (const plan of PRICED_PLAN_IDS) {
      const { name, description, storageMb } = catalog.plans[plan];
      for (const interval of BILLING_INTERVALS) {
        const productId = products[plan][interval];
        const amountMinor = priceOf(catalog, plan, interval);
        if (amountMinor === null) {
          if (!productId) continue;
          const retired = await provider.retireProduct(productId);
          if (!retired.ok) return stop(retired.code);
          products[plan][interval] = null;
          continue;
        }
        const saved = await provider.saveProduct(productId, {
          plan,
          interval,
          name: t(`product.${interval}`, { plan: name ?? input.ownText[plan].name }),
          description: t("product.description", {
            storage: byteSizeLabel(storageMb * 1024 * 1024),
            benefits: listedBenefits(plan, openToArtists())
              .map((benefit) => plans(`benefits.${benefit}`, { ...privatePoolLimits(plan) }))
              .join(". "),
            description: description ?? input.ownText[plan].description,
          }),
          amountMinor,
          currency: catalog.currency,
        });
        if (!saved.ok) return stop(saved.code);
        products[plan][interval] = saved.value;
      }
    }

    // Without the secret, messages cannot be checked: a new address gets a new one.
    const url = webhookUrl();
    const webhook = await provider.saveWebhook(known?.hasSecret ? known.webhookId : null, url);
    if (!webhook.ok) return stop(webhook.code);
    if (before && before.provider !== provider.name && !provider.sandbox) {
      await deleteSandboxSubscriptions(tx);
    }
    await saveBillingConnection(
      {
        ...progress,
        webhookId: webhook.value.id,
        webhookUrl: url,
        catalogVersion: version,
        ...(webhook.value.secret ? { webhookSecret: webhook.value.secret } : {}),
      },
      tx,
    );
    await recordAdminAudit(
      {
        actorUserId: input.actorUserId,
        action: "billing_connected",
        targetType: "billing",
        details: { provider: provider.name },
      },
      tx,
    );
    return { ok: true };
  });
}

export type BillingLinkResult =
  { ok: true; url: string } | { ok: false; code: "not_for_sale" | "has_plan" | "unavailable" };

/** The payment company's own page, where the artist pays. */
export async function startCheckout(
  input: { workspaceId: string; email: string; plan: PricedPlanId; interval: BillingInterval },
  provider: BillingProvider | null = billingProvider(),
  plansOn: boolean = plansEnabled(),
): Promise<BillingLinkResult> {
  const { products } = await billingStatus(provider, plansOn);
  const productId = products[input.plan][input.interval];
  if (!provider || !productId) return { ok: false, code: "not_for_sale" };
  const subscription = await getSubscription(input.workspaceId);
  if (subscription?.provider === provider.name && isLiveStatus(subscription.status)) {
    // Paying twice for one workspace: a change of plan goes through the portal.
    return { ok: false, code: "has_plan" };
  }
  const checkout = await provider.createCheckout({
    workspaceId: input.workspaceId,
    email: input.email,
    productId,
    successUrl: `${planPageUrl()}?checkout=done`,
    returnUrl: planPageUrl(),
  });
  return checkout.ok ? { ok: true, url: checkout.value } : { ok: false, code: "unavailable" };
}

/** Where the artist changes plan or card, cancels and finds invoices. Works even when sales are off. */
export async function openBillingPortal(
  workspaceId: string,
  provider: BillingProvider | null = billingProvider(),
): Promise<BillingLinkResult> {
  const subscription = await getSubscription(workspaceId);
  if (!provider || subscription?.provider !== provider.name) {
    return { ok: false, code: "not_for_sale" };
  }
  const portal = await provider.createPortal(workspaceId, planPageUrl());
  return portal.ok ? { ok: true, url: portal.value } : { ok: false, code: "unavailable" };
}

/**
 * Asks the payment company what this workspace pays for, right after a
 * checkout: its message about the payment can take a moment, or get lost.
 * True when the workspace now has a paid plan.
 */
export async function refreshSubscription(
  workspaceId: string,
  provider: BillingProvider | null = billingProvider(),
  now: Date = new Date(),
): Promise<boolean> {
  if (!provider) return false;
  const reported = await provider.currentSubscription(workspaceId);
  if (!reported.ok || !reported.value) return false;
  const connection = await loadBillingConnection();
  const plan =
    connection?.provider === provider.name
      ? planOfProduct(connection.products, reported.value.productId)
      : null;
  const outcome = await saveReportedSubscription({
    workspaceId,
    provider: provider.name,
    plan,
    occurredAt: now,
    subscription: reported.value,
  });
  return outcome !== "no_plan" && outcome !== "no_workspace";
}

export type WebhookOutcome =
  "processed" | "duplicate" | "stale" | "ignored" | "not_signed" | "unreadable" | "off";

/** Handles one message from the payment company. Each counts once, whatever order they come in. */
export async function receiveBillingWebhook(
  body: string,
  headers: WebhookHeaders,
  provider: BillingProvider | null = billingProvider(),
  now: Date = new Date(),
): Promise<WebhookOutcome> {
  if (!provider) return "off";
  const secret = await loadWebhookSecret(provider.name);
  if (!secret) return "off";
  const event = provider.readWebhook(body, headers, secret, now);
  if (event === null) return "not_signed";
  if (event === "unreadable") {
    log.error("payment message could not be read", { provider: provider.name });
    return "unreadable";
  }
  const outcome = await applyBillingEvent(provider.name, event);
  log.info("payment message handled", { eventId: event.eventId, type: event.type, outcome });
  return outcome;
}

async function applyBillingEvent(
  provider: string,
  event: BillingEvent,
): Promise<"processed" | "duplicate" | "stale" | "ignored"> {
  // Together, so a failure halfway leaves no trace and the next try does it all.
  return db().transaction(async (tx) => {
    if (!(await recordBillingEvent(provider, event, tx))) return "duplicate";
    if (event.kind === "payment") return "processed";
    if (event.kind === "other" || event.workspaceId === null) return "ignored";
    const connection = await loadBillingConnection(tx);
    const plan = connection
      ? planOfProduct(connection.products, event.subscription.productId)
      : null;
    const outcome = await saveReportedSubscription(
      {
        workspaceId: event.workspaceId,
        provider,
        plan,
        occurredAt: event.occurredAt,
        subscription: event.subscription,
      },
      tx,
    );
    if (outcome === "no_plan") {
      log.warn("payment for a product that is not a plan", { eventId: event.eventId });
    }
    if (outcome === "no_plan" || outcome === "no_workspace") return "ignored";
    return outcome === "stale" ? "stale" : "processed";
  });
}

/** Lets a paid plan run out, for an account that was suspended. False when that did not work. */
export async function stopBilling(
  workspaceId: string,
  provider: BillingProvider | null = billingProvider(),
): Promise<boolean> {
  const subscription = await getSubscription(workspaceId);
  if (!subscription || subscription.cancelAtPeriodEnd || !isLiveStatus(subscription.status)) {
    return true;
  }
  if (!provider || provider.name !== subscription.provider) return false;
  return (await provider.cancelAtPeriodEnd(subscription.providerSubscriptionId)).ok;
}
