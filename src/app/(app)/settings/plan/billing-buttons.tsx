"use client";

import { useServerAction } from "@/components/use-server-action";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import type { BillingInterval } from "@/server/domain/billing";
import type { PricedPlanId } from "@/server/domain/plan-settings";
import { buyPlanAction, manageBillingAction, type BillingActionState } from "./actions";

const idle: BillingActionState = { status: "idle" };

function BillingError({ state }: { state: BillingActionState }) {
  const t = useTranslations("planSettings.billingErrors");
  return <FormError message={state.status === "error" ? t(state.code) : null} />;
}

/** One button per way to pay. Each opens the payment company's page. */
export function BuyButtons({
  plan,
  name,
  intervals,
}: {
  plan: PricedPlanId;
  name: string;
  intervals: BillingInterval[];
}) {
  const t = useTranslations("planSettings.buy");
  const [state, action, pending] = useServerAction(buyPlanAction, idle);
  const [pressed, setPressed] = useState<BillingInterval | null>(null);
  return (
    <form action={action} className="mt-auto flex flex-col gap-2">
      <input type="hidden" name="plan" value={plan} />
      {intervals.map((interval) => (
        <Button
          key={interval}
          type="submit"
          name="interval"
          value={interval}
          pending={pending && pressed === interval}
          disabled={pending}
          onClick={() => setPressed(interval)}
          className="h-auto min-h-10 whitespace-normal"
        >
          {t(interval, { plan: name })}
        </Button>
      ))}
      <BillingError state={state} />
    </form>
  );
}

export function ManageBillingButton() {
  const t = useTranslations("planSettings");
  const [state, action, pending] = useServerAction(manageBillingAction, idle);
  return (
    <form action={action} className="flex flex-col items-start gap-2">
      <Button type="submit" variant="outline" pending={pending}>
        {t("manage")}
      </Button>
      <p className="max-w-prose text-sm text-muted-foreground">{t("manageHint")}</p>
      <BillingError state={state} />
    </form>
  );
}
