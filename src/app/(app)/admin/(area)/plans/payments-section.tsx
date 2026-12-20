import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { BILLING_BLOCKERS } from "@/server/domain/billing";
import { billingStatus } from "@/server/services/billing";
import { ConnectForm } from "./connect-form";

/** Whether plans can be bought, and a checklist of what is still missing. */
export async function PaymentsSection() {
  const [t, { blockers, sandbox }] = await Promise.all([
    getTranslations("admin.payments"),
    billingStatus(),
  ]);
  const live = blockers.length === 0;
  // The plans can only be sent with a key and prices; before that the button would only fail.
  const canSend = !blockers.includes("no_key") && !blockers.includes("prices_hidden");
  return (
    <section aria-labelledby="payments-heading" className="flex max-w-prose flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <h3 id="payments-heading" className="font-pixel text-base">
          {t("heading")}
        </h3>
        <Badge variant={live ? "default" : "secondary"}>{live ? t("on") : t("off")}</Badge>
        {sandbox ? <Badge variant="destructive">{t("sandbox")}</Badge> : null}
      </div>
      <p className="text-sm text-muted-foreground">{live ? t("explainOn") : t("explainOff")}</p>
      {sandbox ? <p className="text-sm">{t("sandboxExplain")}</p> : null}
      <ol className="flex flex-col gap-2 pixel-box border bg-card p-4 text-sm">
        {BILLING_BLOCKERS.map((step) => {
          const open = blockers.includes(step);
          return (
            <li key={step} className="flex gap-3">
              <span aria-hidden className={open ? "text-muted-foreground" : "text-primary"}>
                {open ? "○" : "✓"}
              </span>
              <span className="min-w-0">
                <span className="sr-only">{open ? t("stepOpen") : t("stepDone")} </span>
                {t(`steps.${step}`)}{" "}
                {open && step === "legal_missing" ? (
                  <Link href="/admin/legal" className="underline underline-offset-4">
                    {t("openLegal")}
                  </Link>
                ) : null}
              </span>
            </li>
          );
        })}
      </ol>
      {canSend ? <ConnectForm /> : null}
    </section>
  );
}
