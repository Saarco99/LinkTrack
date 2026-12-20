import { getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { ALERT_KINDS } from "@/server/domain/server-alerts";
import type { AlertSettings } from "@/server/services/server-alerts";
import { AlertButtons } from "./alert-buttons";

/** Whether this admin gets an email when the server has a problem. */
export async function AlertsSection({ settings }: { settings: AlertSettings }) {
  const t = await getTranslations("admin.health.alerts");
  const { mailer, email, confirmed, wanted, others } = settings;
  const on = mailer && confirmed && wanted;
  return (
    <section
      aria-labelledby="alerts-heading"
      className="flex min-w-0 flex-col gap-3 pixel-box border bg-card p-4 text-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="alerts-heading" className="font-pixel text-base">
          {t("heading")}
        </h3>
        <Badge variant={on ? "success" : "secondary"}>{t(on ? "on" : "off")}</Badge>
      </div>
      {mailer ? (
        <>
          <div className="text-muted-foreground">
            <p>{t("what")}</p>
            <ul className="list-disc ps-5">
              {ALERT_KINDS.map((kind) => (
                <li key={kind}>{t(`kinds.${kind}`)}</li>
              ))}
            </ul>
          </div>
          <p className="break-words">
            {t(confirmed ? (wanted ? "to" : "turnedOff") : "unconfirmed", { email })}
          </p>
          {others.length > 0 ? (
            <p className="break-words">{t("others", { emails: others.join(", ") })}</p>
          ) : null}
          {confirmed ? <AlertButtons wanted={wanted} email={email} /> : null}
          <p className="text-muted-foreground">{t("limit")}</p>
        </>
      ) : (
        <p className="text-muted-foreground">{t("noMailer")}</p>
      )}
    </section>
  );
}
