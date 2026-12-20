"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { connectBillingAction, type ConnectState } from "./payments-actions";

const idle: ConnectState = { status: "idle" };

export function ConnectForm() {
  const t = useTranslations("admin.payments");
  const [state, action, pending] = useActionState(connectBillingAction, idle);
  return (
    <form action={action} className="flex flex-col items-start gap-2">
      <Button type="submit" disabled={pending}>
        {pending ? t("sending") : t("send")}
      </Button>
      <FormError message={state.status === "error" ? t(`errors.${state.code}`) : null} />
    </form>
  );
}
