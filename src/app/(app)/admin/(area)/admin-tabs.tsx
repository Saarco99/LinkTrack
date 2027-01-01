"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

const TABS = [
  { key: "overview", href: "/admin" },
  { key: "health", href: "/admin/health" },
  { key: "users", href: "/admin/users" },
  { key: "tickets", href: "/admin/tickets" },
  { key: "pool", href: "/admin/pool" },
  { key: "artistPages", href: "/admin/artist-pages" },
  { key: "testers", href: "/admin/testers" },
  { key: "plans", href: "/admin/plans" },
  { key: "legal", href: "/admin/legal" },
  { key: "audit", href: "/admin/audit" },
] as const;

/**
 * `showPlans`: false on a personal copy, which has no plans (ADR 0005).
 * `showArtistPages`: false while this server has none.
 */
export function AdminTabs({
  showPlans,
  showArtistPages,
}: {
  showPlans: boolean;
  showArtistPages: boolean;
}) {
  const t = useTranslations("admin.tabs");
  const pathname = usePathname();
  const isThere = (key: (typeof TABS)[number]["key"]) =>
    key === "plans" ? showPlans : key === "artistPages" ? showArtistPages : true;
  const isActive = (href: string) =>
    href === "/admin" ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
  return (
    <nav aria-label={t("label")}>
      <ul className="flex flex-wrap gap-2">
        {TABS.filter((tab) => isThere(tab.key)).map((tab) => {
          const active = isActive(tab.href);
          return (
            <li key={tab.key}>
              <Link
                href={tab.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "inline-flex pixel-box border px-3 py-2 font-pixel text-xs",
                  "focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                  active
                    ? "bg-signal/15 text-signal"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t(tab.key)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
