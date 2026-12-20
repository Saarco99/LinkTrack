import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { POLAR_API_VERSION, polarProvider } from "./polar";

const WORKSPACE = "0b7d9a52-6c1f-4a08-9f3e-2d4c5b6a7980";
const NOW = new Date("2026-12-20T12:00:00Z");
const SECRET = `whsec_${Buffer.from("a secret of some length").toString("base64")}`;

type Answer = { status?: number; body?: unknown };

function provider(...answers: Answer[]) {
  const queue = [...answers];
  const fetch = vi.fn<typeof globalThis.fetch>(async () => {
    const answer = queue.shift();
    if (!answer) throw new TypeError("fetch failed");
    return Response.json(answer.body ?? {}, { status: answer.status ?? 200 });
  });
  const requests = () =>
    fetch.mock.calls.map(([url, init]) => ({
      method: init?.method,
      url: String(url),
      body: typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined,
    }));
  return {
    polar: polarProvider({ accessToken: "polar_oat_test", sandbox: true, fetch }),
    fetch,
    requests,
  };
}

const product = {
  plan: "pro",
  interval: "yearly",
  name: "LinkTrack Pro",
  description: "10 GB",
  amountMinor: 9000,
  currency: "USD",
} as const;

describe("products", () => {
  it("creates a yearly product with the exact price, in the test environment", async () => {
    const { polar, requests, fetch } = provider({ status: 201, body: { id: "new" } });
    expect(await polar.saveProduct(null, product)).toEqual({ ok: true, value: "new" });
    expect(requests()[0]).toMatchObject({
      method: "POST",
      url: "https://sandbox-api.polar.sh/v1/products/",
      body: {
        recurring_interval: "year",
        prices: [{ amount_type: "fixed", price_amount: 9000, price_currency: "usd" }],
      },
    });
    const headers = new Headers(fetch.mock.calls[0]?.[1]?.headers);
    expect(headers.get("Polar-Version")).toBe(POLAR_API_VERSION);
  });
  it("updates a known product without its interval, which cannot change", async () => {
    const { polar, requests } = provider({ body: { id: "known" } });
    expect(await polar.saveProduct("known", product)).toEqual({ ok: true, value: "known" });
    expect(requests()).toHaveLength(1);
    expect(requests()[0]?.body).not.toHaveProperty("recurring_interval");
  });
  it("makes a new one when the known product is gone", async () => {
    const { polar } = provider({ status: 404 }, { status: 201, body: { id: "new" } });
    expect(await polar.saveProduct("gone", product)).toEqual({ ok: true, value: "new" });
  });
  it("does not make a second product when Polar is only down", async () => {
    const { polar, requests } = provider({ status: 503 });
    expect(await polar.saveProduct("known", product)).toEqual({ ok: false, code: "unreachable" });
    expect(requests()).toHaveLength(1);
  });
  it.each([
    [401, "not_allowed"],
    [422, "refused"],
    [429, "unreachable"],
  ])("answers %i with %s", async (status, code) => {
    const { polar } = provider({ status });
    expect(await polar.saveProduct(null, product)).toEqual({ ok: false, code });
  });
  it("survives a lost connection", async () => {
    expect(await provider().polar.retireProduct("known")).toEqual({
      ok: false,
      code: "unreachable",
    });
  });
});

describe("checkout and portal", () => {
  it("ties the purchase to the workspace", async () => {
    const { polar, requests } = provider({ status: 201, body: { url: "https://polar.sh/c/1" } });
    const result = await polar.createCheckout({
      workspaceId: WORKSPACE,
      email: "artist@example.com",
      productId: "pro-month",
      successUrl: "https://app.example.com/settings/plan?checkout=done",
      returnUrl: "https://app.example.com/settings/plan",
    });
    expect(result).toEqual({ ok: true, value: "https://polar.sh/c/1" });
    expect(requests()[0]?.body).toMatchObject({
      products: ["pro-month"],
      external_customer_id: WORKSPACE,
    });
  });
  it("finds nothing for someone who never bought", async () => {
    const { polar } = provider({ status: 404 });
    expect(await polar.currentSubscription(WORKSPACE)).toEqual({ ok: true, value: null });
  });
});

const subscription = {
  id: "sub-1",
  product_id: "pro-month",
  status: "active",
  current_period_end: "2027-01-20T12:00:00Z",
  cancel_at_period_end: false,
  customer: { id: "customer-1", external_id: WORKSPACE, email: "artist@example.com" },
};

function signed(event: unknown, at = NOW, secret = SECRET) {
  const body = JSON.stringify(event);
  const timestamp = String(Math.floor(at.getTime() / 1000));
  const key = Buffer.from(secret.slice("whsec_".length), "base64");
  const signature = createHmac("sha256", key).update(`evt-1.${timestamp}.${body}`).digest("base64");
  return { body, headers: { id: "evt-1", timestamp, signature: `v1,${signature}` } };
}

const read = ({ body, headers }: ReturnType<typeof signed>) =>
  provider().polar.readWebhook(body, headers, SECRET, NOW);

const event = (type: string, data: unknown) => ({ type, timestamp: "2026-12-20T11:59:58Z", data });

describe("webhooks", () => {
  it("reads a signed subscription change", () => {
    expect(read(signed(event("subscription.updated", subscription)))).toEqual({
      kind: "subscription",
      eventId: "evt-1",
      type: "subscription.updated",
      occurredAt: new Date("2026-12-20T11:59:58Z"),
      workspaceId: WORKSPACE,
      subscription: {
        customerId: "customer-1",
        subscriptionId: "sub-1",
        productId: "pro-month",
        status: "active",
        currentPeriodEnd: new Date("2027-01-20T12:00:00Z"),
        cancelAtPeriodEnd: false,
      },
    });
  });
  it("refuses a wrong secret, a changed body, an old message and missing headers", () => {
    const good = signed(event("subscription.updated", subscription));
    const other = `whsec_${Buffer.from("another secret here").toString("base64")}`;
    expect(read(signed({ type: "x" }, NOW, other))).toBeNull();
    expect(read({ ...good, body: good.body.replace("active", "paused") })).toBeNull();
    expect(read(signed({ type: "x" }, new Date("2026-12-20T11:54:00Z")))).toBeNull();
    const { polar } = provider();
    const none = { id: null, timestamp: null, signature: null };
    expect(polar.readWebhook(good.body, none, SECRET, NOW)).toBeNull();
    // An empty secret must never make an empty key that anyone can sign with.
    expect(polar.readWebhook(good.body, good.headers, "", NOW)).toBeNull();
  });
  it.each([
    ["unpaid", "canceled"],
    ["paused", "canceled"],
    ["past_due", "past_due"],
  ])("reads %s as %s", (status, expected) => {
    const result = read(signed(event("subscription.updated", { ...subscription, status })));
    expect(result).toMatchObject({ subscription: { status: expected } });
  });
  it("does not guess at a status it does not know", () => {
    const odd = { ...subscription, status: "floating" };
    expect(read(signed(event("subscription.updated", odd)))).toBe("unreadable");
  });
  it("keeps a buyer from elsewhere apart from every workspace", () => {
    const customer = { id: "customer-2", external_id: "shop-42" };
    expect(
      read(signed(event("subscription.created", { ...subscription, customer }))),
    ).toMatchObject({ workspaceId: null });
  });
  it("counts the tax in a payment and in a refund", () => {
    const order = {
      total_amount: 1080,
      refunded_amount: 0,
      refunded_tax_amount: 0,
      status: "paid",
      currency: "usd",
      customer: subscription.customer,
    };
    expect(read(signed(event("order.paid", order)))).toMatchObject({
      kind: "payment",
      amountMinor: 1080,
      currency: "USD",
      status: "paid",
    });
    const refunded = {
      ...order,
      refunded_amount: 500,
      refunded_tax_amount: 40,
      status: "partially_refunded",
    };
    expect(read(signed(event("order.refunded", refunded)))).toMatchObject({
      amountMinor: 540,
      status: "partially_refunded",
    });
  });
  it("passes over events it does not need", () => {
    expect(read(signed(event("checkout.created", {})))).toMatchObject({ kind: "other" });
  });
});
