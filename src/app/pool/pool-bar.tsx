"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { Logo } from "@/components/brand/logo";
import { PixelIcon, type PixelIconName } from "@/components/pixel/icons";
import { InboxBadge } from "@/components/pool/inbox-badge";
import { cn } from "@/lib/utils";
import type { InboxCount } from "@/server/services/pool-news";

type Place = { key: "feed" | "inbox" | "mine" | "you"; href: string; icon: PixelIconName };
const INBOX: Place = { key: "inbox", href: "/pool/inbox", icon: "chat" };
const PLACES: Place[] = [
  { key: "feed", href: "/pool", icon: "headphones" },
  INBOX,
  { key: "mine", href: "/pool/mine", icon: "heart" },
  { key: "you", href: "/pool/settings", icon: "user" },
];

const LINK =
  "relative inline-flex h-full min-w-11 items-center justify-center gap-2 font-pixel text-sm focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none focus-visible:ring-inset md:text-base";

/** The one bar of the pool's pages (ADR-0008): the feed keeps the rest of the screen. */
export function PoolBar({
  count,
  isArtist,
  isListener,
}: {
  count: InboxCount;
  isArtist: boolean;
  /** Without a listener side, an artist has only the inbox here. */
  isListener: boolean;
}) {
  const t = useTranslations("pool.nav");
  const pathname = usePathname();
  const isHere = (href: string) =>
    href === "/pool" ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
  return (
    <header className="sticky top-0 z-20 h-(--pool-bar) shrink-0 border-b border-sidebar-border bg-sidebar/95 px-2 backdrop-blur min-[22.5rem]:px-3 md:px-7">
      <div className="flex h-full items-center gap-1 md:gap-6">
        {isArtist ? (
          <Link
            href="/dashboard"
            className={cn(LINK, "me-auto text-foreground hover:text-primary-ink")}
          >
            <PixelIcon name="back" className="rtl:-scale-x-100" />
            {t("artist")}
          </Link>
        ) : (
          <Link
            href="/pool"
            className="tap-room me-auto focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            <Logo className="gap-1.5 min-[22.5rem]:gap-2.5" />
          </Link>
        )}
        <nav aria-label={t("label")} className="h-full">
          <ul className="flex h-full md:gap-6">
            {(isListener ? PLACES : [INBOX]).map(({ key, href, icon }) => (
              <li key={key}>
                <Link
                  href={href}
                  title={t(key)}
                  aria-current={isHere(href) ? "page" : undefined}
                  className={cn(
                    LINK,
                    isHere(href)
                      ? "text-primary-ink shadow-[inset_0_-2px_0_0_currentColor]"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <PixelIcon name={icon} className="size-5" />
                  <span className="sr-only md:not-sr-only">{t(key)}</span>
                  {key === "inbox" ? (
                    <span className="absolute end-0 top-1 md:static">
                      <InboxBadge count={count} />
                    </span>
                  ) : null}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </header>
  );
}
