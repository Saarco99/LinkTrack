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
    <nav aria-label={t("label")} className="mt-2 border-b border-border">
      <ol className="flex gap-1">
        {STEPS.map((step, index) => {
          const href = `/campaigns/${campaignId}/${step}`;
          const current = pathname === href;
          return (
            <li key={step}>
              <Link
                href={href}
                aria-current={current ? "page" : undefined}
                className={cn(
                  "-mb-px inline-block border-b-2 px-3 py-2 text-sm",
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
