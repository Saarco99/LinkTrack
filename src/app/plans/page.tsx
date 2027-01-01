import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";
import { PageTitle } from "@/components/page-title";
import { PlanCard } from "@/components/plans/plan-card";
import { TeamDeals } from "@/components/plans/team-deals";
import { Badge } from "@/components/ui/badge";
import { PublicShell } from "@/components/public/public-shell";
import { buttonVariants } from "@/components/ui/button";
import { messageList } from "@/lib/message-list";
import { publicMetadata } from "@/lib/public-metadata";
import { shownPlans } from "@/server/domain/plan-settings";
import { billingStatus } from "@/server/services/billing";
import { planNames } from "@/server/services/plan-names";
import { isPersonalCopy } from "@/server/services/licence";
import { planCatalog } from "@/server/services/plans";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("plans");
  return publicMetadata({
    path: "/plans",
    title: t("metaTitle"),
    description: t("metaDescription"),
  });
}

// The plans are read when someone opens the page, so a change in the admin area counts at once.
export const instant = false;

/** A price shows only once an admin turned prices on, and a way to buy only once payments work. */
export default async function PlansPage() {
  await connection();
  // A personal copy has no plans (ADR 0005).
  if (isPersonalCopy()) notFound();
  const [t, site, catalog, names, billing] = await Promise.all([
    getTranslations("plans"),
    getTranslations("publicSite"),
    planCatalog(),
    planNames(),
    billingStatus(),
  ]);
  const onSale = billing.blockers.length === 0;
  return (
    <PublicShell current="plans">
      <div className="flex flex-col gap-4">
        <PageTitle tagline="plans">{t("title")}</PageTitle>
        <p className="max-w-3xl text-muted-foreground">{t("intro")}</p>
        {onSale ? (
          <p className="max-w-3xl">{t("saleNote")}</p>
        ) : (
          <p className="max-w-3xl">
            <span className="font-pixel text-signal">{t("soon")}.</span> {t("soonNote")}
          </p>
        )}
      </div>

      <ul aria-label={t("listLabel")} className="grid gap-5 md:grid-cols-3">
        {shownPlans(catalog).map((plan) => (
          <PlanCard
            key={plan.id}
            plan={plan}
            heading="h2"
            badge={
              plan.id === "basic" || onSale ? null : (
                <Badge variant="secondary">{t("cardSoon")}</Badge>
              )
            }
          >
            {plan.id === "basic" ? (
              <Link
                href="/sign-up/artist"
                className={buttonVariants({ className: "mt-auto self-start" })}
              >
                {t("startFree")}
              </Link>
            ) : onSale ? (
              <Link
                href="/settings/plan"
                className={buttonVariants({ variant: "outline", className: "mt-auto self-start" })}
              >
                {t("choose", { plan: names[plan.id] })}
              </Link>
            ) : null}
          </PlanCard>
        ))}
      </ul>
      <p className="max-w-3xl text-sm text-muted-foreground">{t("storageHint")}</p>
      <TeamDeals />

      <section aria-labelledby="included-title" className="flex flex-col gap-3">
        <h2 id="included-title" className="font-pixel text-xl text-signal">
          {t("includedHeading")}
        </h2>
        <ul className="flex max-w-3xl flex-col gap-2">
          {messageList(t.raw("included")).map((point, index) => (
            <li key={index} className="flex gap-2">
              <span aria-hidden className="text-primary">
                ▸
              </span>
              <span className="min-w-0">{point}</span>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="coming-title" className="flex flex-col gap-2">
        <h2 id="coming-title" className="font-pixel text-xl text-muted-foreground">
          {t("comingHeading")}
        </h2>
        <p className="max-w-3xl text-sm text-muted-foreground">{t("coming")}</p>
      </section>

      <div className="flex flex-wrap gap-3">
        <Link href="/features" className={buttonVariants({ variant: "secondary" })}>
          {site("features")}
        </Link>
        <Link href="/guide" className={buttonVariants({ variant: "secondary" })}>
          {site("guide")}
        </Link>
      </div>
    </PublicShell>
  );
}
