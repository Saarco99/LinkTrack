import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import type { FormValues } from "@/lib/form";
import { requireAdmin } from "@/server/auth/admin";
import {
  planFieldName,
  priceInputText,
  PRICED_PLAN_IDS,
  storageInputText,
  type PlanCatalog,
  type PlanText,
} from "@/server/domain/plan-settings";
import { PLAN_IDS, type PlanId } from "@/server/domain/plans";
import { loadPlanCatalog } from "@/server/repositories/plan-settings";
import { ownPlanText } from "@/server/services/plan-names";
import { isPersonalCopy } from "@/server/services/licence";
import { plansEnabled } from "@/server/services/plans";
import { PaymentsSection } from "./payments-section";
import { PlanSettingsForm } from "./plan-settings-form";

export const instant = false;

/** The saved settings as the form shows them. */
function formValues(catalog: PlanCatalog, own: Record<PlanId, PlanText>): FormValues {
  const values: FormValues = { currency: catalog.currency };
  if (catalog.showPrices) values.showPrices = "on";
  for (const plan of PLAN_IDS) {
    const { name, description, storageMb } = catalog.plans[plan];
    values[planFieldName(plan, "name")] = name ?? own[plan].name;
    values[planFieldName(plan, "description")] = description ?? own[plan].description;
    values[planFieldName(plan, "storage")] = storageInputText(storageMb);
  }
  for (const plan of PRICED_PLAN_IDS) {
    const { monthlyPriceMinor, yearlyPriceMinor } = catalog.plans[plan];
    values[planFieldName(plan, "monthlyPrice")] = priceInputText(
      monthlyPriceMinor,
      catalog.currency,
    );
    values[planFieldName(plan, "yearlyPrice")] = priceInputText(yearlyPriceMinor, catalog.currency);
  }
  return values;
}

export default async function AdminPlansPage() {
  await requireAdmin();
  // A personal copy has no plans to set up.
  if (isPersonalCopy()) notFound();
  // Read even while plans are off, so everything can be prepared before that.
  const [t, own, { catalog, version }] = await Promise.all([
    getTranslations("admin.plans"),
    ownPlanText(),
    loadPlanCatalog(),
  ]);
  return (
    <section aria-labelledby="plans-heading" className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <h2 id="plans-heading" className="font-pixel text-xl">
          {t("heading")}
        </h2>
        <p className="max-w-prose text-sm text-muted-foreground">{t("explain")}</p>
        {plansEnabled() ? null : (
          <p className="max-w-prose pixel-box border bg-card p-3 text-sm">{t("plansOff")}</p>
        )}
      </div>

      <PlanSettingsForm
        values={formValues(catalog, own)}
        version={version}
        plansOn={plansEnabled()}
      />

      <PaymentsSection />

      <section aria-labelledby="benefits-heading" className="flex max-w-prose flex-col gap-2">
        <h3 id="benefits-heading" className="font-pixel text-base">
          {t("benefitsHeading")}
        </h3>
        <p className="text-sm text-muted-foreground">{t("benefits")}</p>
      </section>
      <section aria-labelledby="same-heading" className="flex max-w-prose flex-col gap-2">
        <h3 id="same-heading" className="font-pixel text-base">
          {t("sameHeading")}
        </h3>
        <p className="text-sm text-muted-foreground">{t("same")}</p>
      </section>
      <section aria-labelledby="unbuilt-heading" className="flex max-w-prose flex-col gap-2">
        <h3 id="unbuilt-heading" className="font-pixel text-base">
          {t("unbuiltHeading")}
        </h3>
        <p className="text-sm text-muted-foreground">{t("unbuilt")}</p>
        <ul className="list-disc ps-5 text-sm text-muted-foreground">
          <li>{t("unbuiltSeats")}</li>
        </ul>
      </section>
    </section>
  );
}
