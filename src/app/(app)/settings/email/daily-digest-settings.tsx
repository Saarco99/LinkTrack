"use client";

import { useServerAction } from "@/components/use-server-action";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { saveDailyDigestAction, type DailyDigestState } from "./actions";

const idleState: DailyDigestState = { status: "idle" };

export function DailyDigestSettings({
  enabled,
  canChange,
}: {
  enabled: boolean;
  canChange: boolean;
}) {
  const t = useTranslations("emailAccount.dailyDigest");
  const [state, saveAction, saving] = useServerAction(saveDailyDigestAction, idleState);
  return (
    <section
      aria-labelledby="daily-digest-heading"
      className="pixel-box flex max-w-xl flex-col gap-4 border bg-card p-5"
    >
      <div className="flex flex-col gap-1">
        <h2 id="daily-digest-heading" className="font-pixel text-xl">
          {t("title")}
        </h2>
        <p className="text-sm text-muted-foreground">{t("description")}</p>
        <p className="text-sm">{enabled ? t("enabled") : t("disabled")}</p>
      </div>
      <p className="text-sm text-muted-foreground">{t("deliveryNote")}</p>
      {canChange ? (
        <form action={saveAction} className="flex flex-col items-start gap-2">
          <input type="hidden" name="enabled" value={enabled ? "off" : "on"} />
          <Button type="submit" variant={enabled ? "secondary" : "default"} pending={saving}>
            {enabled ? t("turnOff") : t("turnOn")}
          </Button>
          {state.status === "error" ? (
            <p role="alert" className="text-sm text-destructive">
              {t(`errors.${state.error}`)}
            </p>
          ) : null}
        </form>
      ) : (
        <p className="text-sm text-muted-foreground">{t("ownerOnly")}</p>
      )}
    </section>
  );
}
