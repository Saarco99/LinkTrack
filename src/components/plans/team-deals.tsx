import { getTranslations } from "next-intl/server";
import { buttonVariants } from "@/components/ui/button";
import { env } from "@/lib/env";
import { teamDealMailto } from "@/lib/mailto";

/**
 * Below the plan options: labels, managers and groups of artists write to
 * support for a team deal instead of running a copy for everyone. Hidden
 * without SUPPORT_EMAIL.
 */
export async function TeamDeals() {
  const supportEmail = env().SUPPORT_EMAIL;
  if (!supportEmail) return null;
  const t = await getTranslations("plans");
  return (
    <section
      aria-labelledby="team-deals-title"
      className="flex max-w-3xl flex-col gap-3 pixel-box border bg-card p-5"
    >
      <h2 id="team-deals-title" className="font-pixel text-xl">
        {t("teams.heading")}
      </h2>
      <p className="text-sm text-muted-foreground">{t("teams.body")}</p>
      <a
        href={teamDealMailto(supportEmail)}
        className={buttonVariants({ variant: "outline", className: "self-start" })}
      >
        {t("teams.button")}
      </a>
    </section>
  );
}
