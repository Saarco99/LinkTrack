"use client";

import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { NavBars, SidebarPlaces, type NavPlace } from "@/components/nav/nav-bars";
import { useArtistPlaces } from "@/components/nav/use-artist-places";
import { useIsActive } from "@/components/nav/use-place";
import type { PixelIconName } from "@/components/pixel/icons";
import { InboxBadge } from "@/components/pool/inbox-badge";
import type { InboxCount } from "@/server/services/pool-news";

type Place = { key: "feed" | "inbox" | "mine" | "you"; href: string; icon: PixelIconName };
const FEED: Place = { key: "feed", href: "/pool", icon: "headphones" };
const INBOX: Place = { key: "inbox", href: "/pool/inbox", icon: "chat" };
const SENT_TO_YOU = `${INBOX.href}?show=sent`;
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
  hasArtistPage,
  hasSentToYou,
}: {
  userId: string;
  name: string;
  pictureId: string | null;
  count: InboxCount;
  isArtist: boolean;
  /** Without a listener side, an artist has only the inbox here. */
  isListener: boolean;
  hasArtistPage: boolean;
  /** The inbox then opens on the promos, its first part. */
  hasSentToYou: boolean;
}) {
  const t = useTranslations("pool.nav");
  const pathname = usePathname();
  const isActive = useIsActive();
  const artistPlaces = useArtistPlaces(hasArtistPage);
  const places = (isListener ? PLACES : [INBOX]).map(({ key, href, icon }): NavPlace => {
    const isHere = key === "feed" ? pathname === href : isActive(href);
    return {
      href: key === "inbox" && hasSentToYou ? SENT_TO_YOU : href,
      icon,
      label: t(key),
      current: isHere ? "page" : undefined,
      news: key === "inbox" ? <InboxBadge count={count} /> : undefined,
    };
  });
  return (
    <NavBars
      userId={userId}
      label={t(isListener || !hasSentToYou ? "label" : "inbox")}
      home={isListener ? FEED.href : INBOX.href}
      person={{
        name,
        pictureId,
        // An artist has the same menu on both sides, and their listener settings under You.
        places: isArtist
          ? artistPlaces
          : { own: [{ href: YOU.href, icon: YOU.icon, label: t("settings") }] },
      }}
      sidebar={<SidebarPlaces places={places} />}
      way={isArtist ? { href: "/dashboard", icon: "disc", label: t("artist") } : undefined}
      tabs={places}
    />
  );
}
