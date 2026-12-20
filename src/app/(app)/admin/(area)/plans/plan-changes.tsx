import { useFormatter, useTranslations } from "next-intl";
import { byteSizeLabel } from "@/lib/byte-size";
import { priceDisplay, type PlanChange, type PlanCurrency } from "@/server/domain/plan-settings";
import type { PlanNames } from "@/server/services/plan-names";

const MB = 1024 * 1024;

/** What changed, old value and new, in the preview and in the log. */
export function PlanChanges({ changes, names }: { changes: PlanChange[]; names: PlanNames }) {
  const t = useTranslations("admin.plans.changes");
  const own = useTranslations("plans");
  const format = useFormatter();

  const price = (amountMinor: number | null, currency: PlanCurrency) => {
    if (amountMinor === null) return t("noPrice");
    const { value, options } = priceDisplay(amountMinor, currency);
    return format.number(value, options);
  };
  const values = (change: PlanChange): [from: string, to: string] => {
    switch (change.field) {
      case "currency":
        return [change.from, change.to];
      case "showPrices":
        return [t(change.from ? "on" : "off"), t(change.to ? "on" : "off")];
      case "name":
        return [change.from ?? own(`${change.plan}.name`), change.to ?? own(`${change.plan}.name`)];
      case "description":
        return [
          change.from ?? own(`${change.plan}.blurb`),
          change.to ?? own(`${change.plan}.blurb`),
        ];
      case "storageMb":
        return [byteSizeLabel(change.from * MB), byteSizeLabel(change.to * MB)];
      case "monthlyPriceMinor":
      case "yearlyPriceMinor":
        return [price(change.from, change.fromCurrency), price(change.to, change.toCurrency)];
    }
  };

  return (
    <ul className="flex flex-col gap-1 text-sm">
      {changes.map((change) => {
        const [from, to] = values(change);
        const field = t(`fields.${change.field}`);
        return (
          <li
            key={"plan" in change ? `${change.plan}-${change.field}` : change.field}
            className="wrap-anywhere"
          >
            {"plan" in change
              ? t("planLine", { plan: names[change.plan], field, from, to })
              : t("siteLine", { field, from, to })}
          </li>
        );
      })}
    </ul>
  );
}
