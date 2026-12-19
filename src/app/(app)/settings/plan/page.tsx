import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { PageTitle } from "@/components/page-title";
import { Badge } from "@/components/ui/badge";
import { byteSizeLabel } from "@/lib/byte-size";
import { requireMember } from "@/server/auth/session";
import { PLAN_IDS } from "@/server/domain/plans";
import { plansEnabled, planStorageLimit, workspacePlan } from "@/server/services/plans";
import { storageUsage } from "@/server/services/track-audio";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("planSettings");
  return { title: t("title") };
}

export default async function PlanPage() {
  const t = await getTranslations("common");
  return (
    <Suspense fallback={<p className="text-muted-foreground">{t("loading")}</p>}>
      <PlanContent />
    </Suspense>
  );
}

async function PlanContent() {
  const { membership } = await requireMember();
  // Without plans there is nothing to show, so there is no such page.
  if (!plansEnabled()) notFound();
  const [standing, usage, t, plans, format] = await Promise.all([
    workspacePlan(membership.workspaceId),
    storageUsage(membership.workspaceId),
    getTranslations("planSettings"),
    getTranslations("plans"),
    getFormatter(),
  ]);
  if (standing.plan === "unlimited") notFound();

  const { usedBytes, limitBytes } = usage;
  const percent = limitBytes ? Math.min(100, Math.round((usedBytes / limitBytes) * 100)) : 0;
  const full = limitBytes !== null && usedBytes >= limitBytes;
  const usedLabel = t("used", {
    used: byteSizeLabel(usedBytes),
    limit: byteSizeLabel(limitBytes ?? 0),
  });
  const note = () => {
    if (standing.source === "paid") return t("paidNote");
    if (standing.source !== "given") return t("basicNote");
    const endsAt = standing.grant?.endsAt;
    // The end is stored as the last moment of a UTC day.
    return endsAt
      ? t("givenUntil", {
          date: format.dateTime(endsAt, { dateStyle: "medium", timeZone: "UTC" }),
        })
      : t("givenForever");
  };

  return (
    <>
      <PageTitle tagline="plan">{t("title")}</PageTitle>

      <section
        aria-labelledby="current-plan"
        className="flex flex-col gap-5 pixel-box border bg-card p-5"
      >
        <div className="flex flex-col gap-2">
          <h2 id="current-plan" className="font-pixel text-2xl">
            {t("current", { plan: plans(`${standing.plan}.name`) })}
          </h2>
          <p className="max-w-prose text-sm text-muted-foreground">{note()}</p>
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
              className={full ? "h-full bg-destructive" : "h-full bg-primary"}
              style={{ width: `${percent}%` }}
            />
          </div>
          {full ? <p className="text-sm">{t("full")}</p> : null}
        </div>
      </section>

      <section aria-labelledby="all-plans" className="flex flex-col gap-4">
        <h2 id="all-plans" className="font-pixel text-xl">
          {t("allHeading")}
        </h2>
        <ul className="grid gap-4 sm:grid-cols-3">
          {PLAN_IDS.map((plan) => (
            <li
              key={plan}
              aria-labelledby={`plan-${plan}`}
              className="flex flex-col gap-3 pixel-box border bg-card p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 id={`plan-${plan}`} className="font-pixel text-xl">
                  {plans(`${plan}.name`)}
                </h3>
                {plan === standing.plan ? (
                  <Badge>{t("yours")}</Badge>
                ) : plan === "basic" ? null : (
                  <Badge variant="secondary">{plans("cardSoon")}</Badge>
                )}
              </div>
              <p className="text-sm text-muted-foreground">{plans(`${plan}.blurb`)}</p>
              <p className="font-pixel text-3xl text-primary">
                {byteSizeLabel(planStorageLimit(plan) ?? 0)}
              </p>
            </li>
          ))}
        </ul>
        <p className="max-w-prose text-sm text-muted-foreground">{plans("storageHint")}</p>
      </section>
    </>
  );
}
