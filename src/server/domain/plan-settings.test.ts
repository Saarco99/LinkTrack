import { describe, expect, it } from "vitest";
import {
  countOverLimit,
  DEFAULT_PLAN_CATALOG,
  parsePlanForm,
  parsePriceMinor,
  planChanges,
  planChangeSchema,
  priceInputText,
  shownPlans,
  storageInputText,
  type PlanCatalog,
} from "./plan-settings";

const GB = 1024 ** 3;
const OWN = {
  basic: { name: "Basic", description: "For your first promos." },
  pro: { name: "Pro", description: "For a growing catalogue." },
  max: { name: "Max", description: "For lots of WAV files." },
};
const FORM = {
  currency: "USD",
  "basic-name": "Basic",
  "basic-description": "For your first promos.",
  "basic-storage": "1",
  "pro-name": "Pro",
  "pro-description": "For a growing catalogue.",
  "pro-storage": "10",
  "max-name": "Max",
  "max-description": "For lots of WAV files.",
  "max-storage": "50",
};

/** The default form with these fields changed; undefined leaves one blank. */
function parse(changes: Record<string, string | undefined> = {}) {
  const input = Object.entries({ ...FORM, ...changes }).filter(
    (entry): entry is [string, string] => entry[1] !== undefined,
  );
  return parsePlanForm(Object.fromEntries(input), OWN);
}
function catalogOf(changes: Record<string, string | undefined>): PlanCatalog {
  const parsed = parse(changes);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.fieldErrors));
  return parsed.catalog;
}
const errorsOf = (changes: Record<string, string | undefined>) => {
  const parsed = parse(changes);
  return parsed.ok ? {} : parsed.fieldErrors;
};

const PAID_BENEFITS = [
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
const everything = { artistPages: true, sentToYou: true, privatePools: true };

describe("the defaults", () => {
  it("give 1, 10 and 50 GB, the app's own names and no price", () => {
    const untouched = { name: null, description: null, price: { kind: "hidden" } };
    expect(shownPlans(DEFAULT_PLAN_CATALOG, everything)).toEqual([
      { id: "basic", ...untouched, storageMb: 1024, benefits: [] },
      { id: "pro", ...untouched, storageMb: 10_240, benefits: PAID_BENEFITS },
      { id: "max", ...untouched, storageMb: 51_200, benefits: PAID_BENEFITS },
    ]);
  });

  it("are what the untouched form saves", () => {
    expect(catalogOf({})).toEqual(DEFAULT_PLAN_CATALOG);
  });

  it("say nothing about sending: pace and caps are the same on every plan", () => {
    for (const plan of Object.values(DEFAULT_PLAN_CATALOG.plans)) {
      expect(Object.keys(plan).sort()).toEqual([
        "description",
        "monthlyPriceMinor",
        "name",
        "storageMb",
        "yearlyPriceMinor",
      ]);
    }
  });
});

describe("parsePriceMinor", () => {
  it("keeps exact amounts in the smallest unit", () => {
    expect(parsePriceMinor("7", "USD")).toBe(700);
    expect(parsePriceMinor("7.5", "USD")).toBe(750);
    expect(parsePriceMinor("7,05", "EUR")).toBe(705);
    // 4.35 * 100 is 434.99999999999994 as a fraction.
    expect(parsePriceMinor("4.35", "USD")).toBe(435);
    expect(parsePriceMinor("1200", "JPY")).toBe(1200);
  });

  it("refuses what is not a price in that currency", () => {
    for (const text of ["", "free", "-7", "$7", "7.005", "1,000", "7.", ".5", "1e3"]) {
      expect(parsePriceMinor(text, "USD")).toBeNull();
    }
    expect(parsePriceMinor("7.5", "JPY")).toBeNull();
  });

  it("round-trips through the form", () => {
    for (const amount of [1, 99, 435, 700, 1990]) {
      expect(parsePriceMinor(priceInputText(amount, "USD"), "USD")).toBe(amount);
    }
    expect(priceInputText(700, "USD")).toBe("7");
    expect(priceInputText(750, "USD")).toBe("7.50");
    expect(priceInputText(1200, "JPY")).toBe("1200");
    expect(priceInputText(null, "USD")).toBe("");
  });
});

describe("parsePlanForm", () => {
  it("reads every field", () => {
    const catalog = catalogOf({
      currency: "EUR",
      showPrices: "on",
      "pro-name": "Studio",
      "pro-storage": "12.5",
      "pro-monthlyPrice": "7",
      "pro-yearlyPrice": "70",
      "max-monthlyPrice": "19.90",
    });
    expect(catalog).toMatchObject({ currency: "EUR", showPrices: true });
    expect(catalog.plans.pro).toEqual({
      name: "Studio",
      description: null,
      storageMb: 12_800,
      monthlyPriceMinor: 700,
      yearlyPriceMinor: 7000,
    });
    expect(catalog.plans.max).toMatchObject({ monthlyPriceMinor: 1990, yearlyPriceMinor: null });
  });

  it("never gives Basic a price, even when one is sent", () => {
    expect(catalogOf({ "basic-monthlyPrice": "5" }).plans.basic.monthlyPriceMinor).toBeNull();
  });

  it("reports every field that is wrong at once", () => {
    expect(
      errorsOf({
        "basic-name": undefined,
        "pro-name": "a".repeat(25),
        "max-description": "a".repeat(121),
        "max-storage": "lots",
        "pro-monthlyPrice": "cheap",
        "max-yearlyPrice": "10001",
      }),
    ).toEqual({
      "basic-name": "name_required",
      "pro-name": "name_too_long",
      "max-description": "description_too_long",
      "max-storage": "storage_invalid",
      "pro-monthlyPrice": "price_invalid",
      "max-yearlyPrice": "price_too_high",
    });
    expect(errorsOf({ currency: "BTC" })).toEqual({ currency: "currency_invalid" });
  });

  it("refuses no storage, because 0 means no limit where it is read", () => {
    for (const storage of ["0", "0.0", undefined, "-1", "10001", "1,000"]) {
      expect(errorsOf({ "max-storage": storage })).toEqual({ "max-storage": "storage_invalid" });
    }
  });

  it("keeps every tenth of a GB through the form", () => {
    for (const text of ["0.1", "0.5", "1.5", "9.9"]) {
      const { storageMb } = catalogOf({ "basic-storage": text }).plans.basic;
      expect(storageInputText(storageMb)).toBe(text);
    }
  });

  it("refuses a higher plan that gives less, and two plans with one name", () => {
    expect(errorsOf({ "pro-storage": "0.5", "max-name": "PRO" })).toEqual({
      "pro-storage": "storage_order",
      "max-name": "name_taken",
    });
    // A plan may take another plan's old name.
    expect(errorsOf({ "pro-name": "Max", "max-name": "Label" })).toEqual({});
  });

  it("shows prices only once each paid plan has one", () => {
    expect(errorsOf({ showPrices: "on", "pro-monthlyPrice": "7" })).toEqual({
      "max-monthlyPrice": "price_missing",
    });
  });

  it("refuses a year that costs more than 12 months", () => {
    expect(errorsOf({ "pro-monthlyPrice": "7", "pro-yearlyPrice": "84.01" })).toEqual({
      "pro-yearlyPrice": "yearly_too_high",
    });
    expect(errorsOf({ "pro-monthlyPrice": "7", "pro-yearlyPrice": "84" })).toEqual({});
  });
});

describe("shownPlans", () => {
  const prices = {
    "pro-monthlyPrice": "7",
    "pro-yearlyPrice": "70",
    "max-monthlyPrice": "19",
  };

  it("leaves every amount out while prices are hidden", () => {
    const shown = shownPlans(catalogOf(prices), everything);
    expect(shown.map((plan) => plan.price)).toEqual([
      { kind: "hidden" },
      { kind: "hidden" },
      { kind: "hidden" },
    ]);
    expect(JSON.stringify(shown)).not.toMatch(/700|1900/);
  });

  it("gives the prices once an admin shows them", () => {
    expect(
      shownPlans(catalogOf({ ...prices, showPrices: "on" }), everything).map((p) => p.price),
    ).toEqual([
      { kind: "free" },
      { kind: "paid", currency: "USD", monthlyMinor: 700, yearlyMinor: 7000 },
      { kind: "paid", currency: "USD", monthlyMinor: 1900, yearlyMinor: null },
    ]);
  });
});

describe("planChanges", () => {
  it("is empty when nothing changed", () => {
    expect(planChanges(catalogOf({}), catalogOf({}))).toEqual([]);
  });

  it("lists old and new values, in a shape the log can read back", () => {
    const changes = planChanges(
      catalogOf({ "pro-monthlyPrice": "7" }),
      catalogOf({
        currency: "EUR",
        showPrices: "on",
        "pro-name": "Studio",
        "pro-storage": "5",
        "pro-monthlyPrice": "7",
        "max-monthlyPrice": "19",
      }),
    );
    expect(changes).toEqual([
      { field: "currency", from: "USD", to: "EUR" },
      { field: "showPrices", from: false, to: true },
      { field: "name", plan: "pro", from: null, to: "Studio" },
      { field: "storageMb", plan: "pro", from: 10_240, to: 5120 },
      // The same number, but not the same money.
      {
        field: "monthlyPriceMinor",
        plan: "pro",
        from: 700,
        to: 700,
        fromCurrency: "USD",
        toCurrency: "EUR",
      },
      {
        field: "monthlyPriceMinor",
        plan: "max",
        from: null,
        to: 1900,
        fromCurrency: "USD",
        toCurrency: "EUR",
      },
    ]);
    expect(planChangeSchema.array().parse(JSON.parse(JSON.stringify(changes)))).toEqual(changes);
  });
});

describe("countOverLimit", () => {
  it("counts who stores more than the new limit of their own plan", () => {
    const workspaces = [
      { plan: "basic" as const, usedBytes: GB },
      { plan: "basic" as const, usedBytes: GB + 1 },
      { plan: "pro" as const, usedBytes: 6 * GB },
      { plan: "max" as const, usedBytes: 6 * GB },
    ];
    expect(countOverLimit(workspaces, catalogOf({}))).toEqual({ basic: 1, pro: 0, max: 0 });
    expect(countOverLimit(workspaces, catalogOf({ "pro-storage": "5" }))).toEqual({
      basic: 1,
      pro: 1,
      max: 0,
    });
  });
});
