"use client";

import { ActionForm } from "@/components/action-form";
import { useServerAction } from "@/components/use-server-action";
import { useTranslations } from "next-intl";
import { useFormStatus } from "react-dom";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { idleFormState } from "@/lib/form";
import { saveAlertsWantedAction, sendTestAlertAction } from "./actions";

const ERRORS = ["no_mailer", "not_confirmed", "too_many", "not_sent"] as const;

export function AlertButtons({ wanted, email }: { wanted: boolean; email: string }) {
  const t = useTranslations("admin.health.alerts");
  const [state, sendTest, sending, notReached] = useServerAction(
    sendTestAlertAction,
    idleFormState,
  );
  const code = state.status === "error" ? ERRORS.find((known) => known === state.formError) : null;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-3">
        <form action={sendTest}>
          <Button type="submit" variant="outline" pending={sending}>
            {t("test")}
          </Button>
        </form>
        <ActionForm action={saveAlertsWantedAction}>
          <input type="hidden" name="alerts" value={wanted ? "off" : "on"} />
          <SwitchButton wanted={wanted} />
        </ActionForm>
      </div>
      <FormError message={code ? t(`errors.${code}`) : null} />
      <p role="status" className="break-words empty:hidden">
        {state.status === "saved" && !notReached ? t("testSent", { email }) : null}
      </p>
    </div>
  );
}

function SwitchButton({ wanted }: { wanted: boolean }) {
  const t = useTranslations("admin.health.alerts");
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant={wanted ? "secondary" : "default"} pending={pending}>
      {t(wanted ? "turnOff" : "turnOn")}
    </Button>
  );
}
