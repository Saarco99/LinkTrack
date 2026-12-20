import { createHmac, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createSubscription, createWorkspace } from "@tests/integration/fixtures";
import { polarProvider } from "@/server/billing/polar";
import type { BillingProvider } from "@/server/billing/types";
import { db } from "@/server/db/client";
import {
  adminAuditEvent,
  billingConnection,
  billingEvent,
  legalPage,
  planCatalog,
  user,
  workspaceSubscription,
} from "@/server/db/schema";
import { LEGAL_PAGE_SLUGS } from "@/server/domain/legal-pages";
import { DEFAULT_PLAN_CATALOG } from "@/server/domain/plan-settings";
import { getSubscription, loadBillingConnection } from "@/server/repositories/billing-connection";
import { publishLegalPage } from "@/server/repositories/legal-pages";
import { savePlanCatalog } from "@/server/repositories/plan-settings";
import {
  billingStatus,
  connectBilling,
  openBillingPortal,
  receiveBillingWebhook,
  refreshSubscription,
  startCheckout,
  stopBilling,
} from "./billing";
import { effectivePlan } from "./plans";

vi.mock("next-intl/server", () => ({
  getTranslations: async () => (key: string) => key,
}));

const SECRET = `whsec_${Buffer.from("integration test secret").toString("base64")}`;
const real = polarProvider({ accessToken: "polar_oat_test", sandbox: false });

/** Stands in for Polar's site. Signatures are read by the real code. */
function fakeProvider(changes: Partial<BillingProvider> = {}): BillingProvider {
  let next = 0;
  return {
    name: "polar",
    sandbox: false,
    saveProduct: vi.fn(async (id, { plan, interval }) => {
      next += 1;
      return { ok: true, value: id ?? `${plan}-${interval}-${next}` } as const;
    }),
    retireProduct: vi.fn(async () => ({ ok: true, value: null }) as const),
    saveWebhook: vi.fn(
      async (id) =>
        ({ ok: true, value: { id: id ?? "hook-1", secret: id ? null : SECRET } }) as const,
    ),
    createCheckout: vi.fn(async () => ({ ok: true, value: "https://polar.sh/pay" }) as const),
    createPortal: vi.fn(async () => ({ ok: true, value: "https://polar.sh/portal" }) as const),
    currentSubscription: vi.fn(async () => ({ ok: true, value: null }) as const),
    cancelAtPeriodEnd: vi.fn(async () => ({ ok: true, value: null }) as const),
    readWebhook: real.readWebhook,
    ...changes,
  };
}

const ownText = { pro: { name: "Pro", description: "P" }, max: { name: "Max", description: "M" } };
let admin = "";

async function setPrices(version: number, monthly: { pro: number; max: number }, yearly = 9000) {
  const { plans } = DEFAULT_PLAN_CATALOG;
  const saved = await savePlanCatalog({
    version,
    actorUserId: admin,
    catalog: {
      currency: "USD",
      showPrices: true,
      plans: {
        ...plans,
        pro: { ...plans.pro, monthlyPriceMinor: monthly.pro, yearlyPriceMinor: yearly || null },
        max: { ...plans.max, monthlyPriceMinor: monthly.max },
      },
    },
  });
  expect(saved.ok).toBe(true);
}

const connect = (provider: BillingProvider) =>
  connectBilling({ actorUserId: admin, ownText }, provider);

async function clearSite() {
  await db().delete(billingConnection);
  await db().delete(planCatalog);
  await db().delete(legalPage);
  await db().delete(billingEvent);
}

beforeEach(async () => {
  await clearSite();
  const [row] = await db()
    .insert(user)
    .values({ name: "Robin Example", email: `billing-${randomUUID()}@example.com` })
    .returning({ id: user.id });
  admin = row!.id;
});
afterAll(clearSite);

/** Everything an admin does before the first sale. */
async function openForSale(provider = fakeProvider()) {
  await setPrices(0, { pro: 900, max: 1900 });
  for (const slug of LEGAL_PAGE_SLUGS) {
    await publishLegalPage({ slug, body: "# Text", actorUserId: admin });
  }
  expect(await connect(provider)).toEqual({ ok: true });
  return provider;
}

describe("opening for sale", () => {
  it("lists what is missing, and sells only when nothing is", async () => {
    expect((await billingStatus(null, false)).blockers).toEqual([
      "no_key",
      "plans_off",
      "prices_hidden",
      "legal_missing",
      "not_connected",
    ]);
    const provider = await openForSale();
    const status = await billingStatus(provider, true);
    expect(status.blockers).toEqual([]);
    expect(status.products.pro.monthly).toMatch(/^pro-monthly/);
    expect(status.products.pro.yearly).toMatch(/^pro-yearly/);
    // Max has no yearly price, so there is nothing to buy by the year.
    expect(status.products.max.yearly).toBeNull();
    expect(await billingStatus(provider, false)).toMatchObject({ blockers: ["plans_off"] });
  });

  it("stops selling after a price change until the new price is sent", async () => {
    const provider = await openForSale();
    const before = (await billingStatus(provider, true)).products;
    await setPrices(1, { pro: 1000, max: 1900 }, 0);
    const status = await billingStatus(provider, true);
    expect(status.blockers).toEqual(["not_connected"]);
    expect(status.products.pro.monthly).toBeNull();

    expect(await connect(provider)).toEqual({ ok: true });
    const after = (await billingStatus(provider, true)).products;
    expect(after.pro.monthly).toBe(before.pro.monthly);
    expect(provider.saveProduct).toHaveBeenLastCalledWith(
      before.max.monthly,
      expect.objectContaining({ amountMinor: 1900 }),
    );
    // The yearly price is gone, so its product goes off sale.
    expect(provider.retireProduct).toHaveBeenCalledWith(before.pro.yearly);
    expect(after.pro.yearly).toBeNull();
  });

  it("keeps what was created when it stops halfway, and never sells from that", async () => {
    const down = fakeProvider({
      saveWebhook: async () => ({ ok: false, code: "unreachable" }),
    });
    await setPrices(0, { pro: 900, max: 1900 });
    expect(await connect(down)).toEqual({ ok: false, code: "unreachable" });
    const kept = await loadBillingConnection();
    expect(kept?.products.pro.monthly).not.toBeNull();
    expect((await billingStatus(down, true)).blockers).toContain("not_connected");

    const back = fakeProvider();
    expect(await connect(back)).toEqual({ ok: true });
    expect(back.saveProduct).toHaveBeenCalledWith(kept?.products.pro.monthly, expect.anything());
  });

  it("starts over for the real site and forgets test purchases", async () => {
    const workspaceId = await createWorkspace();
    const sandbox = await openForSale(fakeProvider({ name: "polar-sandbox", sandbox: true }));
    await createSubscription(workspaceId, {
      plan: "max",
      status: "active",
      provider: "polar-sandbox",
    });
    const live = fakeProvider();
    expect((await billingStatus(live, true)).blockers).toEqual(["not_connected"]);
    expect(await connect(live)).toEqual({ ok: true });
    expect(live.saveProduct).not.toHaveBeenCalledWith(expect.any(String), expect.anything());
    expect(await getSubscription(workspaceId)).toBeNull();
    expect((await billingStatus(sandbox, true)).blockers).toEqual(["not_connected"]);
  });

  it("needs prices, and writes to the admin log", async () => {
    expect(await connect(fakeProvider())).toEqual({ ok: false, code: "prices_missing" });
    await openForSale();
    const log = await db()
      .select({ action: adminAuditEvent.action })
      .from(adminAuditEvent)
      .where(eq(adminAuditEvent.actorUserId, admin));
    expect(log).toContainEqual({ action: "billing_connected" });
  });
});

describe("buying", () => {
  const buy = (workspaceId: string, provider: BillingProvider, interval: "monthly" | "yearly") =>
    startCheckout(
      { workspaceId, email: "artist@example.com", plan: "max", interval },
      provider,
      true,
    );

  it("opens the payment page for what is on sale only", async () => {
    const workspaceId = await createWorkspace();
    const provider = fakeProvider();
    expect(await buy(workspaceId, provider, "monthly")).toEqual({
      ok: false,
      code: "not_for_sale",
    });
    await openForSale(provider);
    expect(await buy(workspaceId, provider, "monthly")).toEqual({
      ok: true,
      url: "https://polar.sh/pay",
    });
    expect(await buy(workspaceId, provider, "yearly")).toEqual({ ok: false, code: "not_for_sale" });
  });

  it("never sells a second plan to a workspace that pays already", async () => {
    const workspaceId = await createWorkspace();
    const provider = await openForSale();
    await createSubscription(workspaceId, { plan: "pro", status: "past_due", provider: "polar" });
    expect(await buy(workspaceId, provider, "monthly")).toEqual({ ok: false, code: "has_plan" });
    expect(await openBillingPortal(workspaceId, provider)).toMatchObject({ ok: true });
    expect(await openBillingPortal(await createWorkspace(), provider)).toMatchObject({ ok: false });
  });
});

describe("messages from the payment company", () => {
  let provider: BillingProvider;
  let workspaceId = "";
  let subscriptionId = "";
  beforeEach(async () => {
    subscriptionId = `sub-${randomUUID()}`;
    provider = await openForSale();
    workspaceId = await createWorkspace();
  });

  async function receive(input: {
    id?: string;
    at?: string;
    type?: string;
    data?: Record<string, unknown>;
    secret?: string;
  }) {
    const { products } = await billingStatus(provider, true);
    const now = new Date();
    const body = JSON.stringify({
      type: input.type ?? "subscription.updated",
      timestamp: input.at ?? now.toISOString(),
      data: {
        id: subscriptionId,
        product_id: products.pro.monthly,
        status: "active",
        current_period_end: new Date(now.getTime() + 30 * 86_400_000).toISOString(),
        cancel_at_period_end: false,
        customer: { id: "customer-1", external_id: workspaceId },
        ...input.data,
      },
    });
    const id = input.id ?? randomUUID();
    const timestamp = String(Math.floor(now.getTime() / 1000));
    const key = Buffer.from((input.secret ?? SECRET).replace("whsec_", ""), "base64");
    const signature = createHmac("sha256", key)
      .update(`${id}.${timestamp}.${body}`)
      .digest("base64");
    return receiveBillingWebhook(body, { id, timestamp, signature: `v1,${signature}` }, provider);
  }
  const plan = () => effectivePlan(workspaceId, new Date(), true);

  it("gives the plan that was paid for, once", async () => {
    expect(await plan()).toBe("basic");
    expect(await receive({ id: "evt-1" })).toBe("processed");
    expect(await plan()).toBe("pro");
    expect(await receive({ id: "evt-1", data: { status: "canceled" } })).toBe("duplicate");
    expect(await plan()).toBe("pro");
  });

  it("believes the newest message, not the last one to arrive", async () => {
    expect(await receive({ at: "2026-12-20T11:00:00Z" })).toBe("processed");
    const late = { at: "2026-12-20T10:00:00Z", data: { status: "canceled" } };
    expect(await receive(late)).toBe("stale");
    expect(await plan()).toBe("pro");
    const ended = { at: "2026-12-20T12:00:00Z", data: { status: "canceled" } };
    expect(await receive(ended)).toBe("processed");
    expect(await plan()).toBe("basic");
  });

  it("gives nothing for a wrong signature, another product or an unknown workspace", async () => {
    const other = `whsec_${Buffer.from("somebody else's secret").toString("base64")}`;
    expect(await receive({ secret: other })).toBe("not_signed");
    expect(await receive({ data: { product_id: "t-shirt" } })).toBe("ignored");
    const customer = { id: "customer-2", external_id: randomUUID() };
    expect(await receive({ data: { customer } })).toBe("ignored");
    expect(await receive({ data: { status: "floating" } })).toBe("unreadable");
    expect(await plan()).toBe("basic");
    expect(
      await db()
        .select()
        .from(workspaceSubscription)
        .where(eq(workspaceSubscription.workspaceId, workspaceId)),
    ).toEqual([]);
  });

  it("keeps renewing a plan whose product is no longer sold", async () => {
    const yearly = (await billingStatus(provider, true)).products.pro.yearly;
    await receive({ at: "2026-12-20T11:00:00Z", data: { product_id: yearly } });
    expect(await plan()).toBe("pro");
    await setPrices(1, { pro: 900, max: 1900 }, 0);
    expect(await connect(provider)).toEqual({ ok: true });

    const renewed = "2099-01-01T00:00:00.000Z";
    const renewal = { product_id: yearly, current_period_end: renewed };
    expect(await receive({ at: "2026-12-20T12:00:00Z", data: renewal })).toBe("processed");
    expect((await getSubscription(workspaceId))?.currentPeriodEnd?.toISOString()).toBe(renewed);
    expect(await plan()).toBe("pro");
  });

  it("keeps a payment on record with its amount", async () => {
    const order = {
      total_amount: 1062,
      refunded_amount: 0,
      refunded_tax_amount: 0,
      status: "paid",
      currency: "usd",
    };
    expect(await receive({ id: "evt-9", type: "order.paid", data: order })).toBe("processed");
    const [row] = await db()
      .select()
      .from(billingEvent)
      .where(eq(billingEvent.providerEventId, "evt-9"));
    expect(row).toMatchObject({ workspaceId, amountMinor: 1062, currency: "USD", status: "paid" });
  });

  it("finds the plan by asking, when the message has not come yet", async () => {
    const { products } = await billingStatus(provider, true);
    expect(await refreshSubscription(workspaceId, provider)).toBe(false);
    const paid = fakeProvider({
      currentSubscription: async () => ({
        ok: true,
        value: {
          customerId: "customer-1",
          subscriptionId,
          productId: products.max.monthly ?? "",
          status: "active",
          currentPeriodEnd: new Date(Date.now() + 86_400_000),
          cancelAtPeriodEnd: false,
        },
      }),
    });
    expect(await refreshSubscription(workspaceId, paid)).toBe(true);
    expect(await plan()).toBe("max");
  });

  it("cancels the plan of a suspended account, and says so when it could not", async () => {
    expect(await stopBilling(workspaceId, provider)).toBe(true);
    await receive({});
    expect(await stopBilling(workspaceId, provider)).toBe(true);
    expect(provider.cancelAtPeriodEnd).toHaveBeenCalledWith(subscriptionId);
    const down = fakeProvider({
      cancelAtPeriodEnd: async () => ({ ok: false, code: "unreachable" }),
    });
    expect(await stopBilling(workspaceId, down)).toBe(false);
  });
});
