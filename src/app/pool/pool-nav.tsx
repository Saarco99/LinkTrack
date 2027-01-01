"use client";

import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { NavBars, SidebarPlaces, type NavPlace } from "@/components/nav/nav-bars";
import { useHelpHref, useIsActive } from "@/components/nav/use-place";
import type { PixelIconName } from "@/components/pixel/icons";
import { InboxBadge } from "@/components/pool/inbox-badge";
import type { InboxCount } from "@/server/services/pool-news";

type Place = { key: "feed" | "inbox" | "mine" | "you"; href: string; icon: PixelIconName };
const FEED: Place = { key: "feed", href: "/pool", icon: "headphones" };
const INBOX: Place = { key: "inbox", href: "/pool/inbox", icon: "chat" };
const YOU: Place = { key: "you", href: "/pool/settings", icon: "user" };
const PLACES: Place[] = [FEED, INBOX, { key: "mine", href: "/pool/mine", icon: "heart" }, YOU];

/** The bars of the artist app with the pool's places in them (ADR-0008). */
export function PoolNav({
  userId,
  name,
  pictureId,
  count,
  isArtist,
  isListener,
}: {
  userId: string;
  name: string;
  pictureId: string | null;
  count: InboxCount;
  isArtist: boolean;
  /** Without a listener side, an artist has only the inbox here. */
  isListener: boolean;
}) {
  const t = useTranslations("pool.nav");
  const tNav = useTranslations("nav");
  const pathname = usePathname();
  const isActive = useIsActive();
  const helpHref = useHelpHref();
  const places = (isListener ? PLACES : [INBOX]).map(({ key, href, icon }): NavPlace => {
    const isHere = key === "feed" ? pathname === href : isActive(href);
    return {
      href,
      icon,
      label: t(key),
      current: isHere ? "page" : undefined,
      news: key === "inbox" ? <InboxBadge count={count} /> : undefined,
    };
  });
  return (
    <NavBars
      userId={userId}
      label={t("label")}
      home={isListener ? FEED.href : INBOX.href}
      person={{ name, pictureId, href: isListener ? YOU.href : "/settings/profile" }}
      sidebar={<SidebarPlaces places={places} />}
      // Help is a page of the artist app, so a listener alone has none to open.
      beside={
        isArtist
          ? [
              { href: "/dashboard", icon: "disc", label: t("artist") },
              { href: helpHref, icon: "help", label: tNav("help") },
            ]
          : []
      }
      tabs={places}
    />
  );
}
