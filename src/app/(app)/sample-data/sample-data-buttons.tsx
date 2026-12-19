"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { addSampleDataAction, removeSampleDataAction } from "./actions";
import { idleSampleData } from "./state";

export function AddSampleDataButton() {
  const t = useTranslations("sampleData");
  const [state, formAction, pending] = useActionState(addSampleDataAction, idleSampleData);
  return (
    <form action={formAction} className="flex flex-col items-start gap-2">
      <Button type="submit" variant="secondary" disabled={pending}>
        {pending ? t("card.adding") : t("card.add")}
      </Button>
      <p role="status" aria-live="polite" className="text-sm text-destructive">
        {state.status === "error" ? t(`errors.${state.error}`) : null}
      </p>
    </form>
  );
}

export function RemoveSampleDataButton() {
  const t = useTranslations("sampleData");
  const [state, formAction, pending] = useActionState(removeSampleDataAction, idleSampleData);
  return (
    <form action={formAction} className="flex flex-col items-start gap-1 sm:items-end">
      <Button type="submit" variant="outline" size="sm" disabled={pending}>
        {pending ? t("banner.removing") : t("banner.remove")}
      </Button>
      <p role="status" aria-live="polite" className="text-sm text-destructive">
        {state.status === "error" ? t(`errors.${state.error}`) : null}
      </p>
    </form>
  );
}
