"use client";

import { useTranslations } from "next-intl";
import { useServerAction } from "@/components/use-server-action";
import { Button } from "@/components/ui/button";
import { savePoolLineAction, type PoolLineState } from "./actions";

const idleState: PoolLineState = { status: "idle" };

/** Whether the listening pages lead to the track pool after an answer. */
export function PoolLineSetting({ on }: { on: boolean }) {
  const t = useTranslations("look.poolLine");
  const [, saveAction, saving] = useServerAction(savePoolLineAction, idleState);
  return (
    <section
      aria-labelledby="pool-line-heading"
      className="pixel-box flex max-w-xl flex-col gap-4 border bg-card p-5"
    >
      <div className="flex flex-col gap-1">
        <h2 id="pool-line-heading" className="font-pixel text-xl">
          {t("title")}
        </h2>
        <p className="text-sm text-muted-foreground">{t("description")}</p>
        <p role="status" className="text-sm">
          {on ? t("on") : t("off")}
        </p>
      </div>
      <form action={saveAction}>
        <input type="hidden" name="poolLine" value={on ? "off" : "on"} />
        <Button type="submit" variant="secondary" pending={saving}>
          {on ? t("turnOff") : t("turnOn")}
        </Button>
      </form>
    </section>
  );
}
