import { describe, expect, it } from "vitest";
import {
  billingBlockers,
  NO_PRODUCTS,
  planOfProduct,
  replacesStored,
  type StoredSubscription,
} from "./billing";

const at = (time: string) => new Date(`2026-12-20T${time}:00Z`);

const stored: StoredSubscription = {
  plan: "pro",
  provider: "polar",
  providerCustomerId: "customer-1",
  providerSubscriptionId: "sub-1",
  status: "active",
  currentPeriodEnd: at("23:00"),
  cancelAtPeriodEnd: false,
  providerUpdatedAt: at("11:00"),
};
const incoming = {
  provider: "polar",
  subscriptionId: "sub-1",
  status: "active" as const,
  occurredAt: at("12:00"),
};

describe("planOfProduct", () => {
  const products = {
    pro: { monthly: "p-month", yearly: "p-year" },
    max: { monthly: "m-month", yearly: null },
  };
  it("finds the plan behind a monthly or yearly product", () => {
    expect(planOfProduct(products, "p-year")).toBe("pro");
    expect(planOfProduct(products, "m-month")).toBe("max");
  });
  it("knows nothing about other products", () => {
    expect(planOfProduct(products, "t-shirt")).toBeNull();
    expect(planOfProduct(NO_PRODUCTS, "p-month")).toBeNull();
  });
});

describe("replacesStored", () => {
  it("takes the first report", () => {
    expect(replacesStored(null, incoming)).toBe(true);
  });
  it("keeps the newest report of one subscription", () => {
    expect(replacesStored(stored, incoming)).toBe(true);
    expect(replacesStored(stored, { ...incoming, occurredAt: at("10:00") })).toBe(false);
  });
  it("does not let the end of an old subscription take away a new one", () => {
    const ended = { ...incoming, subscriptionId: "sub-0", status: "canceled" as const };
    expect(replacesStored(stored, ended)).toBe(false);
  });
  it("takes a new subscription after the stored one ended, even when reported late", () => {
    const over = { ...stored, status: "canceled" as const };
    const next = { ...incoming, subscriptionId: "sub-2", occurredAt: at("10:59") };
    expect(replacesStored(over, next)).toBe(true);
  });
  it("replaces a test purchase with a real one", () => {
    const test = { ...stored, provider: "polar-sandbox" };
    expect(replacesStored(test, { ...incoming, occurredAt: at("09:00") })).toBe(true);
  });
});

describe("billingBlockers", () => {
  const ready = {
    hasKey: true,
    plansEnabled: true,
    pricesShown: true,
    legalPublished: true,
    connected: true,
  };
  it("is empty when everything is in place", () => {
    expect(billingBlockers(ready)).toEqual([]);
  });
  it("names everything that is missing, in the order to solve it", () => {
    expect(billingBlockers({ ...ready, connected: false, hasKey: false })).toEqual([
      "no_key",
      "not_connected",
    ]);
  });
});
