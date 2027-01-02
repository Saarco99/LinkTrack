import { useFormatter, useTranslations } from "next-intl";
import { useId, type ReactNode } from "react";
import { byteSizeLabel } from "@/lib/byte-size";
import { priceDisplay, type ShownPlan } from "@/server/domain/plan-settings";
import { privatePoolLimits } from "@/server/domain/private-pool";

const MB = 1024 * 1024;

/** One plan as artists and visitors see it; the admin preview shows this same card. */
export function PlanCard({
  plan,
  heading: Heading = "h3",
  badge,
  children,
}: {
  plan: ShownPlan;
  heading?: "h2" | "h3" | "h4";
  badge?: ReactNode;
  children?: ReactNode;
}) {
  const t = useTranslations("plans");
  const headingId = useId();
  return (
    <li
      aria-labelledby={headingId}
      className="flex min-w-0 flex-col gap-4 pixel-box border bg-card p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Heading id={headingId} className="min-w-0 font-pixel text-2xl wrap-anywhere">
          {plan.name ?? t(`${plan.id}.name`)}
        </Heading>
        {badge}
      </div>
      <p className="text-sm wrap-anywhere text-muted-foreground">
        {plan.description ?? t(`${plan.id}.blurb`)}
      </p>
      <PlanPrice plan={plan} />
      <div className="flex flex-col gap-1">
        <span className="text-sm text-muted-foreground">{t("storage")}</span>
        <span className="font-pixel text-4xl text-primary">
          {byteSizeLabel(plan.storageMb * MB)}
        </span>
      </div>
      {plan.benefits.length > 0 ? (
        <div className="flex flex-col gap-1">
          <span className="text-sm text-muted-foreground">{t("benefitsLabel")}</span>
          <ul className="flex flex-col gap-1 text-sm">
            {plan.benefits.map((benefit) => (
              <li key={benefit} className="flex gap-2">
                <span aria-hidden className="text-primary">
                  ▸
                </span>
                <span className="min-w-0">
                  {t(`benefits.${benefit}`, { ...privatePoolLimits(plan.id) })}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {children}
    </li>
  );
}

function PlanPrice({ plan: { price } }: { plan: ShownPlan }) {
  const t = useTranslations("plans");
  const format = useFormatter();
  if (price.kind === "hidden") return null;
  if (price.kind === "free") return <p className="font-pixel text-xl">{t("priceFree")}</p>;
  const label = (amountMinor: number) => {
    const { value, options } = priceDisplay(amountMinor, price.currency);
    return format.number(value, options);
  };
  return (
    <div className="flex flex-col gap-1">
      <p className="font-pixel text-xl">{t("priceMonth", { price: label(price.monthlyMinor) })}</p>
      {price.yearlyMinor === null ? null : (
        <p className="text-sm text-muted-foreground">
          {t("priceYear", { price: label(price.yearlyMinor) })}
        </p>
      )}
    </div>
  );
}
