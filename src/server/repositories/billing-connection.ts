import "server-only";
import { eq, like, sql } from "drizzle-orm";
import { decrypt, encrypt } from "@/server/crypto/encryption";
import { db } from "@/server/db/client";
import {
  billingConnection,
  billingEvent,
  workspace,
  workspaceSubscription,
} from "@/server/db/schema";
import {
  replacesStored,
  type BillingEvent,
  type BillingProducts,
  type ReportedSubscription,
  type StoredSubscription,
} from "@/server/domain/billing";
import type { PricedPlanId } from "@/server/domain/plan-settings";
import type { Executor } from "./messages";

export interface BillingConnection {
  provider: string;
  products: BillingProducts;
  webhookId: string | null;
  webhookUrl: string | null;
  hasSecret: boolean;
  catalogVersion: number | null;
}

export async function loadBillingConnection(
  executor: Executor = db(),
): Promise<BillingConnection | null> {
  const [row] = await executor.select().from(billingConnection);
  if (!row) return null;
  const { provider, products, webhookId, webhookUrl, webhookSecretEncrypted, catalogVersion } = row;
  return {
    provider,
    products,
    webhookId,
    webhookUrl,
    hasSecret: webhookSecretEncrypted !== null,
    catalogVersion,
  };
}

/** Only the webhook route needs it; never sent to a page. */
export async function loadWebhookSecret(provider: string): Promise<string | null> {
  const [row] = await db()
    .select({ secret: billingConnection.webhookSecretEncrypted })
    .from(billingConnection)
    .where(eq(billingConnection.provider, provider));
  return row?.secret ? decrypt("billing", row.secret) : null;
}

/** `webhookSecret` left out keeps the stored one; null clears it. */
export async function saveBillingConnection(
  connection: Omit<BillingConnection, "hasSecret"> & {
    webhookSecret?: string | null;
    updatedBy: string;
  },
  executor: Executor = db(),
): Promise<void> {
  const { webhookSecret, ...rest } = connection;
  const values = {
    ...rest,
    updatedAt: new Date(),
    ...(webhookSecret === undefined
      ? {}
      : { webhookSecretEncrypted: webhookSecret ? encrypt("billing", webhookSecret) : null }),
  };
  await executor
    .insert(billingConnection)
    .values(values)
    .onConflictDoUpdate({ target: billingConnection.id, set: values });
}

/** Test purchases must not count, or stand in the way, once real ones can be made. */
export async function deleteSandboxSubscriptions(executor: Executor = db()): Promise<void> {
  await executor
    .delete(workspaceSubscription)
    .where(like(workspaceSubscription.provider, "%-sandbox"));
}

const subscriptionColumns = {
  plan: workspaceSubscription.plan,
  provider: workspaceSubscription.provider,
  providerCustomerId: workspaceSubscription.providerCustomerId,
  providerSubscriptionId: workspaceSubscription.providerSubscriptionId,
  status: workspaceSubscription.status,
  currentPeriodEnd: workspaceSubscription.currentPeriodEnd,
  cancelAtPeriodEnd: workspaceSubscription.cancelAtPeriodEnd,
  providerUpdatedAt: workspaceSubscription.providerUpdatedAt,
};

export async function getSubscription(
  workspaceId: string,
  executor: Executor = db(),
): Promise<StoredSubscription | null> {
  const [row] = await executor
    .select(subscriptionColumns)
    .from(workspaceSubscription)
    .where(eq(workspaceSubscription.workspaceId, workspaceId));
  return row ?? null;
}

export type SubscriptionOutcome = "saved" | "stale" | "no_workspace" | "no_plan";

/**
 * Stores what the payment company reports, unless something newer is stored
 * already. `plan` is null for a product that is not sold now: somebody who
 * bought it before keeps the plan they have.
 */
export async function saveReportedSubscription(
  input: {
    workspaceId: string;
    provider: string;
    plan: PricedPlanId | null;
    occurredAt: Date;
    subscription: ReportedSubscription;
  },
  executor: Executor = db(),
): Promise<SubscriptionOutcome> {
  const { workspaceId, provider, occurredAt, subscription } = input;
  return executor.transaction(async (tx) => {
    // One report at a time per workspace, so two at once cannot both be "newest".
    const [owner] = await tx
      .select({ id: workspace.id })
      .from(workspace)
      .where(eq(workspace.id, workspaceId))
      .for("update");
    if (!owner) return "no_workspace";
    const stored = await getSubscription(workspaceId, tx);
    const { subscriptionId, customerId, status, currentPeriodEnd, cancelAtPeriodEnd } =
      subscription;
    if (!replacesStored(stored, { provider, subscriptionId, status, occurredAt })) return "stale";
    const renewed =
      stored?.provider === provider && stored.providerSubscriptionId === subscriptionId;
    const plan = input.plan ?? (renewed ? stored.plan : null);
    if (!plan) return "no_plan";
    const values = {
      plan,
      status,
      provider,
      providerCustomerId: customerId,
      providerSubscriptionId: subscriptionId,
      currentPeriodEnd,
      cancelAtPeriodEnd,
      providerUpdatedAt: occurredAt,
      updatedAt: new Date(),
    };
    await tx
      .insert(workspaceSubscription)
      .values({ workspaceId, ...values })
      .onConflictDoUpdate({ target: workspaceSubscription.workspaceId, set: values });
    return "saved";
  });
}

/** Records that an event was handled. False when it was before. */
export async function recordBillingEvent(
  provider: string,
  event: BillingEvent,
  executor: Executor,
): Promise<boolean> {
  const workspaceId = event.kind === "other" ? null : event.workspaceId;
  const payment =
    event.kind === "payment"
      ? { amountMinor: event.amountMinor, currency: event.currency, status: event.status }
      : event.kind === "subscription"
        ? { status: event.subscription.status }
        : {};
  const rows = await executor
    .insert(billingEvent)
    .values({
      provider,
      providerEventId: event.eventId,
      type: event.type,
      // Null when the workspace is gone: a payment stays on record without it.
      workspaceId: sql`(select ${workspace.id} from ${workspace} where ${workspace.id} = ${workspaceId}::uuid)`,
      ...payment,
      processedAt: new Date(),
    })
    .onConflictDoNothing()
    .returning({ id: billingEvent.id });
  return rows.length > 0;
}
