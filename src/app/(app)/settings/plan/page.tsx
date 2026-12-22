import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { PageTitle } from "@/components/page-title";
import { PageLoading } from "@/components/pixel/page-loading";
import { PlanCard } from "@/components/plans/plan-card";
import { TeamDeals } from "@/components/plans/team-deals";
import { Badge } from "@/components/ui/badge";
import { byteSizeLabel } from "@/lib/byte-size";
import { requireMember } from "@/server/auth/session";
import { shownPlans } from "@/server/domain/plan-settings";
import { BILLING_INTERVALS, isLiveStatus } from "@/server/domain/billing";
import { PAST_DUE_GRACE_DAYS } from "@/server/domain/plans";
import { getSubscription } from "@/server/repositories/billing-connection";
import { billingStatus } from "@/server/services/billing";
import { planNames } from "@/server/services/plan-names";
import { planCatalog, plansEnabled, workspacePlan } from "@/server/services/plans";
import { storageUsage } from "@/server/services/track-audio";
import { BuyButtons, ManageBillingButton } from "./billing-buttons";
import { PaymentCheck } from "./payment-check";

const DAY_MS = 86_400_000;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("planSettings");
  return { title: t("title") };
}

export default async function PlanPage({ searchParams }: PageProps<"/settings/plan">) {
  const t = await getTranslations("common");
  return (
    <Suspense fallback={<PageLoading>{t("loading")}</PageLoading>}>
      <PlanContent searchParams={searchParams} />
    </Suspense>
  );
}

async function PlanContent({ searchParams }: Pick<PageProps<"/settings/plan">, "searchParams">) {
  const { membership } = await requireMember();
  // Without plans there is nothing to show, so there is no such page.
  if (!plansEnabled()) notFound();
  const { checkout, paid } = await searchParams;
  const [standing, catalog, names, usage, billing, subscription, t, plans, format] =
    await Promise.all([
      workspacePlan(membership.workspaceId),
      planCatalog(),
      planNames(),
      storageUsage(membership.workspaceId),
      billingStatus(),
      getSubscription(membership.workspaceId),
      getTranslations("planSettings"),
      getTranslations("plans"),
      getFormatter(),
    ]);
  if (standing.plan === "unlimited" || standing.plan === "personal") notFound();

  const subscribed = subscription !== null && isLiveStatus(subscription.status);
  const onSale = billing.blockers.length === 0;
  const isOwner = membership.role === "owner";
  const day = (date: Date) => format.dateTime(date, { dateStyle: "medium" });
  /** When the paid plan renews or ends, also while a given plan is the higher one. */
  const paidNote = () => {
    if (!subscribed) return null;
    const plan = names[subscription.plan];
    const until = subscription.currentPeriodEnd;
    if (subscription.status === "past_due") {
      const graceEnds = new Date(until.getTime() + PAST_DUE_GRACE_DAYS * DAY_MS);
      return t("paymentFailed", { plan, date: day(graceEnds), basic: names.basic });
    }
    return subscription.cancelAtPeriodEnd
      ? t("ends", { plan, date: day(until), basic: names.basic })
      : t("renews", { plan, date: day(until) });
  };

  const { usedBytes, elsewhereBytes, limitBytes } = usage;
  const percent = limitBytes ? Math.min(100, Math.round((usedBytes / limitBytes) * 100)) : 0;
  const full = limitBytes !== null && usedBytes >= limitBytes;
  const usedLabel = t("used", {
    used: byteSizeLabel(usedBytes),
    limit: byteSizeLabel(limitBytes ?? 0),
  });
  const note = () => {
    if (standing.source === "paid") return t("paidNote");
    if (standing.source !== "given") return t("basicNote", { basic: names.basic });
    const endsAt = standing.grant?.endsAt;
    // The end is stored as the last moment of a UTC day.
    return endsAt
      ? t("givenUntil", {
          date: format.dateTime(endsAt, { dateStyle: "medium", timeZone: "UTC" }),
          basic: names.basic,
        })
      : t("givenForever");
  };

  return (
    <>
      <PageTitle tagline="plan">{t("title")}</PageTitle>

      {checkout === "done" ? <PaymentCheck /> : null}
      {paid === "1" && subscribed ? (
        <div className="relative max-w-prose animate-rise">
          <p role="status" className="pixel-box-match bg-card p-4">
            {t("payment.done", { plan: names[subscription.plan] })}
          </p>
          <span aria-hidden className="pointer-events-none absolute start-1/2 top-0 pixel-burst" />
        </div>
      ) : null}

      <section
        aria-labelledby="current-plan"
        className="flex flex-col gap-5 pixel-box border bg-card p-5"
      >
        <div className="flex flex-col gap-2">
          <h2 id="current-plan" className="font-pixel text-2xl">
            {t("current", { plan: names[standing.plan] })}
          </h2>
          <p className="max-w-prose text-sm text-muted-foreground">{note()}</p>
          {subscribed ? <p className="max-w-prose text-sm">{paidNote()}</p> : null}
        </div>
        <div className="flex max-w-md flex-col gap-2">
          <div className="flex flex-wrap justify-between gap-2 text-sm">
            <span id="storage-label">{t("storageHeading")}</span>
            <span className="text-muted-foreground">{usedLabel}</span>
          </div>
          <div
            role="meter"
            aria-labelledby="storage-label"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            aria-valuetext={usedLabel}
            className="h-3 border bg-background"
          >
            <div
              className={`animate-fill h-full ${full ? "bg-destructive" : "bg-primary"}`}
              style={{ width: `${percent}%` }}
            />
          </div>
          {elsewhereBytes > 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("elsewhere", { size: byteSizeLabel(elsewhereBytes), basic: names.basic })}
            </p>
          ) : null}
          {full ? <p className="text-sm">{t("full")}</p> : null}
        </div>
        {subscribed && isOwner ? <ManageBillingButton /> : null}
      </section>

      <section aria-labelledby="all-plans" className="flex flex-col gap-4">
        <h2 id="all-plans" className="font-pixel text-xl">
          {t("allHeading")}
        </h2>
        <ul className="grid gap-4 sm:grid-cols-3">
          {shownPlans(catalog).map((plan) => {
            const { id } = plan;
            const intervals =
              id === "basic" || subscribed || !isOwner
                ? []
                : BILLING_INTERVALS.filter((interval) => billing.products[id][interval] !== null);
            return (
              <PlanCard
                key={id}
                plan={plan}
                badge={
                  id === standing.plan ? (
                    <Badge>{t("yours")}</Badge>
                  ) : id === "basic" || onSale ? null : (
                    <Badge variant="secondary">{plans("cardSoon")}</Badge>
                  )
                }
              >
                {id !== "basic" && intervals.length > 0 ? (
                  <BuyButtons plan={id} name={names[id]} intervals={intervals} />
                ) : null}
              </PlanCard>
            );
          })}
        </ul>
        <p className="max-w-prose text-sm text-muted-foreground">{plans("storageHint")}</p>
        {onSale && !subscribed && isOwner ? (
          <p className="max-w-prose text-sm text-muted-foreground">
            {t.rich("buy.terms", {
              terms: (chunks) => (
                <Link href="/terms" className="underline underline-offset-4">
                  {chunks}
                </Link>
              ),
              refunds: (chunks) => (
                <Link href="/refunds" className="underline underline-offset-4">
                  {chunks}
                </Link>
              ),
            })}
          </p>
        ) : null}
      </section>
      <TeamDeals />
    </>
  );
}
