"use client";

import { useServerAction } from "@/components/use-server-action";
import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import { FormError } from "@/components/form-error";
import { CheckboxField, FormField, SelectField, TextareaField } from "@/components/form-field";
import { PlanCard } from "@/components/plans/plan-card";
import { Button } from "@/components/ui/button";
import { useFirstError } from "@/components/use-first-error";
import type { FormValues } from "@/lib/form";
import {
  PLAN_CURRENCIES,
  PLAN_DESCRIPTION_MAX,
  PLAN_NAME_MAX,
  planFieldName,
} from "@/server/domain/plan-settings";
import { PLAN_IDS, type PlanId } from "@/server/domain/plans";
import type { PlanNames } from "@/server/services/plan-names";
import { planSettingsAction, type PlanFormState, type PlanPreview } from "./actions";
import { PlanChanges } from "./plan-changes";

const KNOWN_ERRORS = [
  "name_required",
  "name_too_long",
  "name_taken",
  "description_required",
  "description_too_long",
  "storage_invalid",
  "storage_order",
  "price_invalid",
  "price_too_high",
  "price_missing",
  "yearly_too_high",
  "currency_invalid",
  "fix_fields",
  "changed_meanwhile",
  "no_changes",
] as const;
type KnownError = (typeof KNOWN_ERRORS)[number];

function isKnown(code: string): code is KnownError {
  return (KNOWN_ERRORS as readonly string[]).includes(code);
}

const IDLE: PlanFormState = { status: "idle" };

const namesIn = (values: FormValues): PlanNames => ({
  basic: values[planFieldName("basic", "name")] ?? "",
  pro: values[planFieldName("pro", "name")] ?? "",
  max: values[planFieldName("max", "name")] ?? "",
});

export function PlanSettingsForm({
  values: saved,
  version,
  plansOn,
}: {
  values: FormValues;
  version: number;
  plansOn: boolean;
}) {
  const t = useTranslations("admin.plans");
  const [state, formAction, pending, notReached] = useServerAction(planSettingsAction, IDLE);
  const form = useFirstError(state);

  if (state.status === "preview") {
    return (
      <form action={formAction} className="flex flex-col gap-6">
        {Object.entries(state.values).map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={value} />
        ))}
        <input type="hidden" name="version" value={state.preview.version} />
        <Preview preview={state.preview} names={namesIn(state.values)} plansOn={plansOn} />
        <div className="flex flex-wrap gap-3">
          <Button type="submit" name="intent" value="confirm" disabled={pending}>
            {t("confirm")}
          </Button>
          <Button type="submit" name="intent" value="edit" variant="outline" disabled={pending}>
            {t("backToEditing")}
          </Button>
        </div>
      </form>
    );
  }

  const failed = state.status === "error" ? state : null;
  const values = state.status === "error" || state.status === "editing" ? state.values : saved;
  const fieldErrors = failed?.fieldErrors ?? {};
  const formError =
    failed?.formError ?? (Object.keys(fieldErrors).length > 0 ? "fix_fields" : undefined);
  const errorText = (code: string | undefined) =>
    code === undefined ? undefined : t(isKnown(code) ? `errors.${code}` : "errors.unknown");
  const field = (plan: PlanId, name: Parameters<typeof planFieldName>[1]) => {
    const id = planFieldName(plan, name);
    return { id, defaultValue: values[id] ?? "", error: errorText(fieldErrors[id]) };
  };

  return (
    <form ref={form} action={formAction} className="flex flex-col gap-6" noValidate>
      <input type="hidden" name="version" value={version} />
      {/* React does not move a select or a checkbox to a new default, so new values mount new fields. */}
      <div key={JSON.stringify(values)} className="flex flex-col gap-6">
        <div className="grid gap-5 lg:grid-cols-3">
          {PLAN_IDS.map((plan) => (
            <fieldset
              key={plan}
              className="flex min-w-0 flex-col gap-4 pixel-box border bg-card p-5"
            >
              <legend className="float-start w-full font-pixel text-lg">
                {t(`legends.${plan}`)}
              </legend>
              <FormField {...field(plan, "name")} label={t("name")} maxLength={PLAN_NAME_MAX} />
              <TextareaField
                {...field(plan, "description")}
                label={t("description")}
                maxLength={PLAN_DESCRIPTION_MAX}
                rows={2}
              />
              <FormField
                {...field(plan, "storage")}
                label={t("storage")}
                inputMode="decimal"
                autoComplete="off"
              />
              {plan === "basic" ? (
                <p className="text-sm text-muted-foreground">{t("basicFree")}</p>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                  <FormField
                    {...field(plan, "monthlyPrice")}
                    label={t("monthlyPrice")}
                    inputMode="decimal"
                    autoComplete="off"
                  />
                  <FormField
                    {...field(plan, "yearlyPrice")}
                    label={t("yearlyPrice")}
                    inputMode="decimal"
                    autoComplete="off"
                  />
                </div>
              )}
            </fieldset>
          ))}
        </div>
        <div className="flex max-w-prose flex-col gap-4">
          <SelectField
            id="currency"
            label={t("currency")}
            hint={t("currencyHint")}
            options={PLAN_CURRENCIES.map((code) => ({
              value: code,
              label: t(`currencies.${code}`),
            }))}
            defaultValue={values.currency}
            error={errorText(fieldErrors.currency)}
          />
          <CheckboxField
            id="showPrices"
            label={t("showPrices")}
            hint={t("showPricesHint")}
            defaultChecked={values.showPrices === "on"}
          />
        </div>
      </div>
      <FormError message={errorText(formError) ?? null} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" name="intent" value="preview" disabled={pending}>
          {t("preview")}
        </Button>
        <p role="status" className="text-sm text-muted-foreground">
          {state.status === "saved" && !notReached ? t(plansOn ? "saved" : "savedPlansOff") : null}
        </p>
      </div>
    </form>
  );
}

function Preview({
  preview,
  names,
  plansOn,
}: {
  preview: PlanPreview;
  names: PlanNames;
  plansOn: boolean;
}) {
  const t = useTranslations("admin.plans.previewStep");
  const heading = useRef<HTMLHeadingElement>(null);
  // The form above was replaced, so the keyboard and the screen move to what is new.
  useEffect(() => heading.current?.focus(), []);
  const over = PLAN_IDS.filter((plan) => preview.overLimit[plan] > 0);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h3 ref={heading} tabIndex={-1} className="scroll-mt-44 font-pixel text-lg outline-none">
          {t("heading")}
        </h3>
        <p className="max-w-prose text-sm text-muted-foreground">
          {plansOn ? null : `${t("plansOff")} `}
          {t(preview.showPrices ? "pricesShown" : "pricesHidden")}
        </p>
      </div>
      <ul aria-label={t("listLabel")} className="grid gap-5 lg:grid-cols-3">
        {preview.plans.map((plan) => (
          <PlanCard key={plan.id} plan={plan} heading="h4" />
        ))}
      </ul>
      <section aria-labelledby="changes-heading" className="flex flex-col gap-2">
        <h4 id="changes-heading" className="font-pixel text-base">
          {t("changesHeading")}
        </h4>
        <PlanChanges changes={preview.changes} names={names} />
      </section>
      <section aria-labelledby="over-heading" className="flex flex-col gap-2">
        <h4 id="over-heading" className="font-pixel text-base">
          {t("overHeading")}
        </h4>
        {over.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("overNone")}</p>
        ) : (
          <>
            <ul className="flex flex-col gap-1 text-sm">
              {over.map((plan) => (
                <li key={plan}>
                  {t("overLine", { count: preview.overLimit[plan], plan: names[plan] })}
                </li>
              ))}
            </ul>
            <p className="max-w-prose text-sm text-muted-foreground">{t("overSafe")}</p>
          </>
        )}
      </section>
    </div>
  );
}
