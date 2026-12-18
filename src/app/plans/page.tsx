import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { PageTitle } from "@/components/page-title";
import { Badge } from "@/components/ui/badge";
import { PublicShell } from "@/components/public/public-shell";
import { buttonVariants } from "@/components/ui/button";
import { messageList } from "@/lib/message-list";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("plans");
  return { title: t("metaTitle") };
}

/*
 * Plan limits from docs/superpowers/specs/2026-12-18-admin-and-plans-design.md
 * §6.1. Paid plans are not on sale, so this page names no price and has no
 * buy button; prices will come from the payment provider, never from here.
 */
const PLANS = ["basic", "pro", "max"] as const;

export default async function PlansPage() {
  const t = await getTranslations("plans");
  const site = await getTranslations("publicSite");
  return (
    <PublicShell current="plans">
      <div className="flex flex-col gap-4">
        <PageTitle tagline="plans">{t("title")}</PageTitle>
        <p className="max-w-3xl text-muted-foreground">{t("intro")}</p>
        <p className="max-w-3xl">
          <span className="font-pixel text-signal">{t("soon")}.</span> {t("soonNote")}
        </p>
      </div>

      <ul aria-label={t("listLabel")} className="grid gap-5 md:grid-cols-3">
        {PLANS.map((plan) => (
          <li
            key={plan}
            aria-labelledby={`plan-${plan}`}
            className="pixel-box flex flex-col gap-4 border bg-card p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id={`plan-${plan}`} className="font-pixel text-2xl">
                {t(`${plan}.name`)}
              </h2>
              {plan === "basic" ? null : <Badge variant="secondary">{t("cardSoon")}</Badge>}
            </div>
            <p className="text-sm text-muted-foreground">{t(`${plan}.blurb`)}</p>
            <div className="flex flex-col gap-1">
              <span className="text-sm text-muted-foreground">{t("storage")}</span>
              <span className="font-pixel text-4xl text-primary">{t(`${plan}.storage`)}</span>
            </div>
            {plan === "basic" ? (
              <Link href="/sign-up" className={buttonVariants({ className: "mt-auto self-start" })}>
                {t("startFree")}
              </Link>
            ) : null}
          </li>
        ))}
      </ul>
      <p className="max-w-3xl text-sm text-muted-foreground">{t("storageHint")}</p>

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

      <p className="max-w-3xl text-sm text-muted-foreground">{t("selfHosted")}</p>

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
