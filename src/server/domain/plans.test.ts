import { describe, expect, it } from "vitest";
import {
  PAST_DUE_GRACE_DAYS,
  PLAN_IDS,
  entitlementsFor,
  planRank,
  planEndOfDay,
  planStanding,
  resolvePlan,
  type PlanInputs,
  type PlanSubscription,
} from "./plans";

const DAY = 86_400_000;
const now = new Date("2026-12-18T12:00:00Z");
const inDays = (days: number) => new Date(now.getTime() + days * DAY);

const paid = (
  plan: PlanSubscription["plan"],
  status: PlanSubscription["status"],
  currentPeriodEnd = inDays(10),
): PlanSubscription => ({ plan, status, currentPeriodEnd });

function resolve(input: Partial<PlanInputs>) {
  return resolvePlan({ billingEnabled: true, subscription: null, grant: null, now, ...input });
}

describe("entitlementsFor", () => {
  it("gives each plan the limits from the plans design", () => {
    expect(PLAN_IDS.map((plan) => [plan, entitlementsFor(plan)])).toEqual([
      ["basic", { storageMb: 1024, listCreditsPerMonth: 0, customBranding: false, teamSeats: 1 }],
      ["pro", { storageMb: 10_240, listCreditsPerMonth: 1, customBranding: true, teamSeats: 1 }],
      ["max", { storageMb: 51_200, listCreditsPerMonth: 3, customBranding: true, teamSeats: 3 }],
    ]);
  });

  it("locks nothing on a server without billing", () => {
    expect(entitlementsFor("unlimited")).toEqual({
      storageMb: null,
      listCreditsPerMonth: Number.MAX_SAFE_INTEGER,
      customBranding: true,
      teamSeats: Number.MAX_SAFE_INTEGER,
    });
  });

  it("says nothing about sending: pace and caps are the same on every plan", () => {
    for (const plan of [...PLAN_IDS, "unlimited"] as const) {
      expect(Object.keys(entitlementsFor(plan)).sort()).toEqual([
        "customBranding",
        "listCreditsPerMonth",
        "storageMb",
        "teamSeats",
      ]);
    }
  });
});

describe("planRank", () => {
  it("orders the plans", () => {
    expect(PLAN_IDS.map(planRank)).toEqual([0, 1, 2]);
  });
});

describe("resolvePlan", () => {
  it("is unlimited with billing off, whatever the rows say", () => {
    expect(resolve({ billingEnabled: false })).toBe("unlimited");
    expect(
      resolve({
        billingEnabled: false,
        subscription: paid("pro", "canceled"),
        grant: { plan: "pro", endsAt: null },
      }),
    ).toBe("unlimited");
  });

  it("is basic without a subscription or a given plan", () => {
    expect(resolve({})).toBe("basic");
  });

  it("follows an active or trialing subscription", () => {
    expect(resolve({ subscription: paid("pro", "active") })).toBe("pro");
    expect(resolve({ subscription: paid("max", "trialing") })).toBe("max");
  });

  it("keeps a past due plan for the grace period, then falls back", () => {
    expect(PAST_DUE_GRACE_DAYS).toBe(7);
    expect(resolve({ subscription: paid("pro", "past_due", inDays(-6)) })).toBe("pro");
    expect(resolve({ subscription: paid("pro", "past_due", inDays(-7)) })).toBe("basic");
    expect(resolve({ subscription: paid("pro", "past_due", inDays(-8)) })).toBe("basic");
  });

  it("gives nothing for a canceled or incomplete subscription", () => {
    expect(resolve({ subscription: paid("pro", "canceled") })).toBe("basic");
    expect(resolve({ subscription: paid("pro", "incomplete") })).toBe("basic");
  });

  it("honours a given plan until it ends", () => {
    expect(resolve({ grant: { plan: "pro", endsAt: null } })).toBe("pro");
    expect(resolve({ grant: { plan: "pro", endsAt: inDays(1) } })).toBe("pro");
    expect(resolve({ grant: { plan: "pro", endsAt: now } })).toBe("basic");
    expect(resolve({ grant: { plan: "pro", endsAt: inDays(-1) } })).toBe("basic");
  });

  it("uses the higher of a given and a paid plan", () => {
    const pro = paid("pro", "active");
    const max = paid("max", "active");
    expect(resolve({ grant: { plan: "max", endsAt: null }, subscription: pro })).toBe("max");
    expect(resolve({ grant: { plan: "pro", endsAt: null }, subscription: max })).toBe("max");
  });
});

describe("planStanding", () => {
  const standing = (input: Partial<PlanInputs>) =>
    planStanding({ billingEnabled: true, subscription: null, grant: null, now, ...input });

  it("says where the plan came from", () => {
    const grant = { plan: "max", endsAt: null } as const;
    expect(standing({ billingEnabled: false, grant })).toEqual({
      plan: "unlimited",
      source: "unlimited",
    });
    expect(standing({})).toEqual({ plan: "basic", source: "basic" });
    expect(standing({ grant, subscription: paid("pro", "active") })).toEqual({
      plan: "max",
      source: "given",
    });
    // Equal plans: the artist is paying for it, so it counts as paid.
    expect(standing({ grant, subscription: paid("max", "active") })).toEqual({
      plan: "max",
      source: "paid",
    });
  });
});

describe("planEndOfDay", () => {
  it("keeps a given plan through the whole last day", () => {
    const endsAt = planEndOfDay("2026-12-31");
    const on = (moment: string) =>
      resolvePlan({
        billingEnabled: true,
        subscription: null,
        grant: { plan: "pro", endsAt },
        now: new Date(moment),
      });
    expect(on("2026-12-31T23:59:59Z")).toBe("pro");
    expect(on("2027-01-01T00:00:00Z")).toBe("basic");
  });
});
