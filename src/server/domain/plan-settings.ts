import { z } from "zod";
import {
  listedBenefits,
  type OpenToArtists,
  DEFAULT_PLAN_STORAGE_MB,
  PLAN_IDS,
  type PlanBenefit,
  type PlanId,
} from "./plans";

/** The site uses one of these for every plan. */
export const PLAN_CURRENCIES = ["USD", "EUR", "GBP", "ILS", "CAD", "AUD", "CHF", "JPY"] as const;
export type PlanCurrency = (typeof PLAN_CURRENCIES)[number];

/** Basic is what every account has without paying, so only these have a price. */
export const PRICED_PLAN_IDS = ["pro", "max"] as const;
export type PricedPlanId = (typeof PRICED_PLAN_IDS)[number];

export const PLAN_NAME_MAX = 24;
export const PLAN_DESCRIPTION_MAX = 120;
const STORAGE_GB_MAX = 10_000;
/** In whole units of the currency: a typing mistake, not a price. */
const PRICE_MAX = 10_000;
const MB_PER_GB = 1024;

export interface PlanText {
  name: string;
  description: string;
}

export interface PlanSettings {
  /** Null: the app's own text, which follows the artist's language. */
  name: string | null;
  description: string | null;
  storageMb: number;
  /** Exact amounts in the currency's smallest unit, such as cents. Null: not decided. */
  monthlyPriceMinor: number | null;
  yearlyPriceMinor: number | null;
}

/** Every plan's settings, and what the plans share. */
export interface PlanCatalog {
  currency: PlanCurrency;
  /** Off until an admin turns it on: no artist or visitor sees a price before that. */
  showPrices: boolean;
  plans: Record<PlanId, PlanSettings>;
}

const defaultPlan = (plan: PlanId): PlanSettings => ({
  name: null,
  description: null,
  storageMb: DEFAULT_PLAN_STORAGE_MB[plan],
  monthlyPriceMinor: null,
  yearlyPriceMinor: null,
});

/** What a server uses until an admin saves plan settings, and always with plans off. */
export const DEFAULT_PLAN_CATALOG: PlanCatalog = {
  currency: "USD",
  showPrices: false,
  plans: { basic: defaultPlan("basic"), pro: defaultPlan("pro"), max: defaultPlan("max") },
};

/** How many decimals the currency has: 2 for dollars, 0 for yen. */
export function currencyDecimals(currency: PlanCurrency): number {
  return (
    new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
      .maximumFractionDigits ?? 2
  );
}

/**
 * "7", "7.5" or "7,50" as an exact whole number of the smallest unit, or null
 * when it is not a price. Text to integer, never through a fraction: 0.1 + 0.2
 * must not decide what someone pays.
 */
export function parsePriceMinor(text: string, currency: PlanCurrency): number | null {
  const decimals = currencyDecimals(currency);
  const match = /^(\d{1,9})(?:[.,](\d+))?$/.exec(text);
  if (!match) return null;
  const fraction = match[2] ?? "";
  if (fraction.length > decimals) return null;
  return Number(`${match[1]}${fraction.padEnd(decimals, "0")}`);
}

/** The amount as it is typed in the form: "7" or "7.50". */
export function priceInputText(amountMinor: number | null, currency: PlanCurrency): string {
  if (amountMinor === null) return "";
  const decimals = currencyDecimals(currency);
  const major = amountMinor / 10 ** decimals;
  return Number.isInteger(major) ? String(major) : major.toFixed(decimals);
}

/** For `Intl.NumberFormat`: "$7" for whole amounts and "$7.50" for the rest. */
export function priceDisplay(amountMinor: number, currency: PlanCurrency) {
  const decimals = currencyDecimals(currency);
  const value = amountMinor / 10 ** decimals;
  return {
    value,
    options: {
      style: "currency" as const,
      currency,
      minimumFractionDigits: Number.isInteger(value) ? 0 : decimals,
    },
  };
}

/** Storage as it is typed in the form: "10" or "0.5". */
export function storageInputText(storageMb: number): string {
  return (storageMb / MB_PER_GB).toFixed(1).replace(/\.0$/, "");
}

const collapse = (value: string) => value.replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ").trim();

const textSchema = (max: number, missing: string, tooLong: string) =>
  z
    .string({ error: missing })
    .transform(collapse)
    .pipe(z.string().min(1, { error: missing }).max(max, { error: tooLong }));

// Never 0: elsewhere a limit of 0 MB means "no limit" (storage-limit.ts).
const storageSchema = z
  .string({ error: "storage_invalid" })
  .regex(/^\d{1,5}([.,]\d)?$/, { error: "storage_invalid" })
  .transform((value) => Math.round(Number(value.replace(",", ".")) * MB_PER_GB))
  .refine((mb) => mb > 0 && mb <= STORAGE_GB_MAX * MB_PER_GB, { error: "storage_invalid" });

const priceSchema = (currency: PlanCurrency) =>
  z
    .string()
    .transform((value, context) => {
      const amount = parsePriceMinor(value, currency);
      if (amount === null || amount === 0) {
        context.addIssue({ code: "custom", message: "price_invalid" });
        return z.NEVER;
      }
      if (amount > PRICE_MAX * 10 ** currencyDecimals(currency)) {
        context.addIssue({ code: "custom", message: "price_too_high" });
        return z.NEVER;
      }
      return amount;
    })
    .optional();

const TEXT_FIELDS = {
  name: textSchema(PLAN_NAME_MAX, "name_required", "name_too_long"),
  description: textSchema(PLAN_DESCRIPTION_MAX, "description_required", "description_too_long"),
};

const catalogSchema = (currency: PlanCurrency) => {
  const price = priceSchema(currency);
  const priced = z.object({
    ...TEXT_FIELDS,
    storage: storageSchema,
    monthlyPrice: price,
    yearlyPrice: price,
  });
  return z.object({
    basic: z.object({ ...TEXT_FIELDS, storage: storageSchema }),
    pro: priced,
    max: priced,
  });
};

type PlanField = "name" | "description" | "storage" | "monthlyPrice" | "yearlyPrice";
/** The form's name for one plan's field, such as "pro-storage". */
export const planFieldName = (plan: PlanId, field: PlanField) => `${plan}-${field}`;

const isPriced = (plan: PlanId): plan is PricedPlanId => plan !== "basic";

export const PLAN_FORM_FIELDS: readonly string[] = [
  "currency",
  "showPrices",
  ...PLAN_IDS.flatMap((plan) => [
    planFieldName(plan, "name"),
    planFieldName(plan, "description"),
    planFieldName(plan, "storage"),
    ...(isPriced(plan)
      ? [planFieldName(plan, "monthlyPrice"), planFieldName(plan, "yearlyPrice")]
      : []),
  ]),
];

export type ParsedPlanForm =
  { ok: true; catalog: PlanCatalog } | { ok: false; fieldErrors: Record<string, string> };

/**
 * Checks the admin form. `input` holds trimmed text without the blank fields
 * (see readForm). A name or description that still equals the app's own text
 * is kept as null, so it goes on following the language.
 */
export function parsePlanForm(
  input: Record<string, string>,
  ownText: Record<PlanId, PlanText>,
): ParsedPlanForm {
  const currency = z.enum(PLAN_CURRENCIES).safeParse(input.currency);
  if (!currency.success) return { ok: false, fieldErrors: { currency: "currency_invalid" } };

  const fieldsOf = (plan: PlanId) => ({
    name: input[planFieldName(plan, "name")],
    description: input[planFieldName(plan, "description")],
    storage: input[planFieldName(plan, "storage")],
    monthlyPrice: input[planFieldName(plan, "monthlyPrice")],
    yearlyPrice: input[planFieldName(plan, "yearlyPrice")],
  });
  const parsed = catalogSchema(currency.data).safeParse({
    basic: fieldsOf("basic"),
    pro: fieldsOf("pro"),
    max: fieldsOf("max"),
  });
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      fieldErrors[issue.path.join("-")] ??= issue.message;
    }
    return { ok: false, fieldErrors };
  }

  const toSettings = (plan: PlanId): PlanSettings => {
    const fields = parsed.data[plan];
    const keep = (value: string, own: string) => (value === own ? null : value);
    return {
      name: keep(fields.name, ownText[plan].name),
      description: keep(fields.description, ownText[plan].description),
      storageMb: fields.storage,
      monthlyPriceMinor: ("monthlyPrice" in fields ? fields.monthlyPrice : undefined) ?? null,
      yearlyPriceMinor: ("yearlyPrice" in fields ? fields.yearlyPrice : undefined) ?? null,
    };
  };
  const catalog: PlanCatalog = {
    currency: currency.data,
    showPrices: input.showPrices === "on",
    plans: { basic: toSettings("basic"), pro: toSettings("pro"), max: toSettings("max") },
  };
  const fieldErrors = crossChecks(catalog, ownText);
  return Object.keys(fieldErrors).length > 0 ? { ok: false, fieldErrors } : { ok: true, catalog };
}

/** What has to fit between the plans once each field makes sense by itself. */
function crossChecks(
  { plans, showPrices }: PlanCatalog,
  ownText: Record<PlanId, PlanText>,
): Record<string, string> {
  const errors: Record<string, string> = {};
  const names = PLAN_IDS.map((plan) => (plans[plan].name ?? ownText[plan].name).toLowerCase());
  PLAN_IDS.forEach((plan, index) => {
    if (names.indexOf(names[index] ?? "") < index)
      errors[planFieldName(plan, "name")] = "name_taken";
    // A workspace with two plans gets the higher one, so a higher plan may never give less.
    const lower = PLAN_IDS[index - 1];
    if (lower && plans[plan].storageMb < plans[lower].storageMb) {
      errors[planFieldName(plan, "storage")] = "storage_order";
    }
  });
  for (const plan of PRICED_PLAN_IDS) {
    const { monthlyPriceMinor: monthly, yearlyPriceMinor: yearly } = plans[plan];
    if (showPrices && monthly === null) {
      errors[planFieldName(plan, "monthlyPrice")] = "price_missing";
    }
    if (monthly !== null && yearly !== null && yearly > monthly * 12) {
      errors[planFieldName(plan, "yearlyPrice")] = "yearly_too_high";
    }
  }
  return errors;
}

/** One changed value, for the preview and the admin log. */
export const planChangeSchema = z.discriminatedUnion("field", [
  z.object({
    field: z.literal("currency"),
    from: z.enum(PLAN_CURRENCIES),
    to: z.enum(PLAN_CURRENCIES),
  }),
  z.object({ field: z.literal("showPrices"), from: z.boolean(), to: z.boolean() }),
  z.object({
    field: z.enum(["name", "description"]),
    plan: z.enum(PLAN_IDS),
    from: z.string().nullable(),
    to: z.string().nullable(),
  }),
  z.object({
    field: z.literal("storageMb"),
    plan: z.enum(PLAN_IDS),
    from: z.number(),
    to: z.number(),
  }),
  z.object({
    field: z.enum(["monthlyPriceMinor", "yearlyPriceMinor"]),
    plan: z.enum(PLAN_IDS),
    from: z.number().nullable(),
    to: z.number().nullable(),
    /** Each amount's own currency: the site's may change in the same step. */
    fromCurrency: z.enum(PLAN_CURRENCIES),
    toCurrency: z.enum(PLAN_CURRENCIES),
  }),
]);
export type PlanChange = z.infer<typeof planChangeSchema>;

/** Every value that differs, in the order the form shows them. */
export function planChanges(from: PlanCatalog, to: PlanCatalog): PlanChange[] {
  const changes: PlanChange[] = [];
  const currencyChanged = from.currency !== to.currency;
  if (currencyChanged) changes.push({ field: "currency", from: from.currency, to: to.currency });
  if (from.showPrices !== to.showPrices) {
    changes.push({ field: "showPrices", from: from.showPrices, to: to.showPrices });
  }
  for (const plan of PLAN_IDS) {
    const before = from.plans[plan];
    const after = to.plans[plan];
    for (const field of ["name", "description"] as const) {
      if (before[field] !== after[field]) {
        changes.push({ field, plan, from: before[field], to: after[field] });
      }
    }
    if (before.storageMb !== after.storageMb) {
      changes.push({ field: "storageMb", plan, from: before.storageMb, to: after.storageMb });
    }
    for (const field of ["monthlyPriceMinor", "yearlyPriceMinor"] as const) {
      const same = before[field] === after[field] && (!currencyChanged || after[field] === null);
      if (same) continue;
      changes.push({
        field,
        plan,
        from: before[field],
        to: after[field],
        fromCurrency: from.currency,
        toCurrency: to.currency,
      });
    }
  }
  return changes;
}

export type ShownPrice =
  | { kind: "hidden" }
  | { kind: "free" }
  | { kind: "paid"; currency: PlanCurrency; monthlyMinor: number; yearlyMinor: number | null };

/** A plan as artists and visitors see it. */
export interface ShownPlan {
  id: PlanId;
  name: string | null;
  description: string | null;
  storageMb: number;
  /** What it gives besides storage; the plans' own list, not a setting. */
  benefits: PlanBenefit[];
  price: ShownPrice;
}

/**
 * The only way plans reach a page that is not for admins. While prices are
 * hidden the amounts are left out here, so no page can show or send one.
 */
export function shownPlans(
  { plans, currency, showPrices }: PlanCatalog,
  has: OpenToArtists,
): ShownPlan[] {
  return PLAN_IDS.map((id) => {
    const { name, description, storageMb, monthlyPriceMinor, yearlyPriceMinor } = plans[id];
    const price = (): ShownPrice => {
      if (!showPrices) return { kind: "hidden" };
      if (!isPriced(id)) return { kind: "free" };
      if (monthlyPriceMinor === null) return { kind: "hidden" };
      return {
        kind: "paid",
        currency,
        monthlyMinor: monthlyPriceMinor,
        yearlyMinor: yearlyPriceMinor,
      };
    };
    return { id, name, description, storageMb, benefits: listedBenefits(id, has), price: price() };
  });
}

/** How many workspaces on each plan store more than these limits allow. */
export function countOverLimit(
  workspaces: readonly { plan: PlanId; usedBytes: number }[],
  { plans }: PlanCatalog,
): Record<PlanId, number> {
  const counts: Record<PlanId, number> = { basic: 0, pro: 0, max: 0 };
  for (const { plan, usedBytes } of workspaces) {
    if (usedBytes > plans[plan].storageMb * MB_PER_GB * MB_PER_GB) counts[plan] += 1;
  }
  return counts;
}
