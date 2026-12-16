import { getTranslations } from "next-intl/server";
import { buttonVariants } from "@/components/ui/button";
import { saveDailyDigestAction } from "./actions";

export async function DailyDigestSettings({ enabled }: { enabled: boolean }) {
  const t = await getTranslations("emailAccount.dailyDigest");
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
      <form action={saveDailyDigestAction}>
        <input type="hidden" name="enabled" value={enabled ? "off" : "on"} />
        <button
          type="submit"
          className={buttonVariants({ variant: enabled ? "secondary" : "default" })}
        >
          {enabled ? t("turnOff") : t("turnOn")}
        </button>
      </form>
    </section>
  );
}
