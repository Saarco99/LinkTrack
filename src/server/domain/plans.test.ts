import { describe, expect, it } from "vitest";
import {
  benefitsOf,
  includesBenefit,
  listedBenefits,
  PAST_DUE_GRACE_DAYS,
  PLAN_BENEFITS,
  PLAN_IDS,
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
  return resolvePlan({ plansEnabled: true, subscription: null, grant: null, now, ...input });
}

describe("planRank", () => {
  it("orders the plans", () => {
    expect(PLAN_IDS.map(planRank)).toEqual([0, 1, 2]);
  });
});

describe("resolvePlan", () => {
  it("is unlimited with plans off, whatever the rows say", () => {
    expect(resolve({ plansEnabled: false })).toBe("unlimited");
    expect(
      resolve({
        plansEnabled: false,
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
    planStanding({ plansEnabled: true, subscription: null, grant: null, now, ...input });

  it("says where the plan came from", () => {
    const grant = { plan: "max", endsAt: null } as const;
    expect(standing({ plansEnabled: false, grant })).toEqual({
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
        plansEnabled: true,
        subscription: null,
        grant: { plan: "pro", endsAt },
        now: new Date(moment),
      });
    expect(on("2026-12-31T23:59:59Z")).toBe("pro");
    expect(on("2027-01-01T00:00:00Z")).toBe("basic");
  });
});

describe("benefits", () => {
  it("gives the look, page words, the catalog, email buttons, an address of one's own, the list Sent to you and private pools to Pro and Max, not to Basic", () => {
    const paid = [
      "ownLook",
      "pageStyle",
      "pageWords",
      "pageVersions",
      "catalog",
      "emailButtons",
      "ownAddress",
      "sentToYou",
      "privatePools",
    ];
    expect(benefitsOf("basic")).toEqual([]);
    expect(benefitsOf("pro")).toEqual(paid);
    expect(benefitsOf("max")).toEqual(paid);
  });

  it("lists nothing that this server does not have", () => {
    const all = { artistPages: true, sentToYou: true, privatePools: true };
    const without = (part: keyof typeof all) => listedBenefits("pro", { ...all, [part]: false });
    expect(without("artistPages")).not.toContain("ownAddress");
    expect(without("sentToYou")).not.toContain("sentToYou");
    expect(without("privatePools")).not.toContain("privatePools");
    expect(without("artistPages")).toContain("emailButtons");
    expect(listedBenefits("pro", all)).toEqual(benefitsOf("pro"));
    expect(listedBenefits("basic", all)).toEqual([]);
  });

  it("locks nothing on a server without plans", () => {
    for (const benefit of PLAN_BENEFITS) expect(includesBenefit("unlimited", benefit)).toBe(true);
  });

  it("never gives a higher plan less", () => {
    PLAN_IDS.slice(1).forEach((plan, index) => {
      const lower = PLAN_IDS[index];
      if (lower) expect(benefitsOf(plan)).toEqual(expect.arrayContaining(benefitsOf(lower)));
    });
  });
});

describe("a personal copy", () => {
  const now = new Date("2027-01-15T12:00:00Z");
  const subscription = {
    plan: "max" as const,
    status: "active" as const,
    currentPeriodEnd: new Date("2027-02-01T00:00:00Z"),
  };

  it("ignores stored plans, paid or given, and whether plans are on", () => {
    for (const plansEnabled of [true, false]) {
      expect(
        planStanding({
          plansEnabled,
          personalCopy: true,
          subscription,
          grant: { plan: "pro", endsAt: null },
          now,
        }),
      ).toEqual({ plan: "personal", source: "personal" });
    }
  });

  it("gets no paid extra", () => {
    for (const benefit of PLAN_BENEFITS) expect(includesBenefit("personal", benefit)).toBe(false);
  });
});
