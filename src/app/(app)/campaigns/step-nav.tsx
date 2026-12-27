"use client";

import { Check } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { CAMPAIGN_STEPS, type CampaignStep } from "@/server/domain/campaign-steps";
import { useMayLeave } from "./step-guard";

/**
 * Where the artist is and what is done. The details are set once, when the
 * campaign is made, so that step is never a link; before there is a campaign
 * none of them is.
 */
export function StepNav({
  campaignId,
  done,
}: {
  campaignId: string | null;
  done: Record<CampaignStep, boolean>;
}) {
  const t = useTranslations("campaigns.steps");
  const pathname = usePathname();
  const mayLeave = useMayLeave();
  return (
    <nav aria-label={t("label")} className="mt-2" data-step-nav>
      {/* Four equal columns whose labels wrap, so a phone shows every step
          without scrolling sideways. */}
      <ol className="grid grid-cols-4 gap-1 border-b border-border">
        {CAMPAIGN_STEPS.map((step, index) => {
          const href = `/campaigns/${campaignId}/${step}`;
          const current = campaignId === null ? step === "details" : pathname === href;
          const label = (
            <>
              <span
                aria-hidden
                className={cn(
                  "flex size-5 shrink-0 items-center justify-center font-pixel text-xs",
                  done[step]
                    ? "bg-success/15 text-success"
                    : current
                      ? "bg-primary text-primary-foreground"
                      : "bg-secondary text-muted-foreground",
                )}
              >
                {done[step] ? <Check className="size-3.5" /> : index + 1}
              </span>
              <span className="min-w-0">
                <span className="sr-only">{index + 1}. </span>
                {t(step)}
                {done[step] ? <span className="sr-only">{t("done")}</span> : null}
              </span>
            </>
          );
          const className = cn(
            "-mb-px flex w-full flex-col items-center gap-1.5 border-b-2 px-0.5 py-2 text-center text-xs sm:flex-row sm:gap-2 sm:px-3 sm:text-start sm:text-sm",
            current
              ? "border-primary font-medium text-foreground"
              : "border-transparent text-muted-foreground",
          );
          return (
            <li key={step} className="flex">
              {campaignId === null || step === "details" ? (
                <span aria-current={current ? "step" : undefined} className={className}>
                  {label}
                </span>
              ) : (
                <Link
                  href={href}
                  aria-current={current ? "page" : undefined}
                  className={cn(className, "hover:text-foreground")}
                  onNavigate={(event) => {
                    if (!current && !mayLeave(step, href)) event.preventDefault();
                  }}
                >
                  {label}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
