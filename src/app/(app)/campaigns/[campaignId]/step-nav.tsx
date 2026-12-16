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
    <nav aria-label={t("label")} className="mt-2 overflow-x-auto">
      {/* The line sits on the list, so scrolling on phones never clips the
          current step's underline. */}
      <ol className="flex min-w-max gap-1 border-b border-border">
        {STEPS.map((step, index) => {
          const href = `/campaigns/${campaignId}/${step}`;
          const current = pathname === href;
          return (
            <li key={step}>
              <Link
                href={href}
                aria-current={current ? "page" : undefined}
                className={cn(
                  "-mb-px inline-block border-b-2 px-3 py-2 text-sm whitespace-nowrap",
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
