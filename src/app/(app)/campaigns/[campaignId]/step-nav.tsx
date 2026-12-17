"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

const STEPS = ["recipients", "message", "review"] as const;

export function StepNav({ campaignId }: { campaignId: string }) {
  const t = useTranslations("campaigns.steps");
  const pathname = usePathname();
  return (
    <nav aria-label={t("label")} className="mt-2">
      {/* Three equal columns whose labels wrap, so a phone shows every step
          without scrolling sideways. */}
      <ol className="grid grid-cols-3 gap-1 border-b border-border">
        {STEPS.map((step, index) => {
          const href = `/campaigns/${campaignId}/${step}`;
          const current = pathname === href;
          return (
            <li key={step} className="flex">
              <Link
                href={href}
                aria-current={current ? "page" : undefined}
                className={cn(
                  "-mb-px block w-full border-b-2 px-2 py-2 text-sm sm:px-3",
                  current
                    ? "border-primary font-medium text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                {t("item", { number: index + 1, step: t(step) })}
              </Link>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
