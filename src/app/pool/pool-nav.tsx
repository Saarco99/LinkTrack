"use client";

import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { AccountSwitch } from "@/components/nav/account-switch";
import { ARTIST_ACCOUNT, LISTENER_ACCOUNT } from "@/components/nav/accounts";
import { NavBars, SidebarPlaces, type NavPlace } from "@/components/nav/nav-bars";
import { useArtistPlaces } from "@/components/nav/use-artist-places";
import { useIsActive } from "@/components/nav/use-place";
import type { PixelIconName } from "@/components/pixel/icons";
import { InboxBadge } from "@/components/pool/inbox-badge";
import type { InboxCount } from "@/server/services/pool-news";

type Place = {
  key: "feed" | "private" | "inbox" | "mine" | "you";
  href: string;
  icon: PixelIconName;
};
const FEED: Place = { key: "feed", href: "/pool", icon: "headphones" };
const PRIVATE: Place = { key: "private", href: "/pool/private", icon: "users" };
const INBOX: Place = { key: "inbox", href: "/pool/inbox", icon: "chat" };
const SENT_TO_YOU = `${INBOX.href}?show=sent`;
const MINE: Place = { key: "mine", href: "/pool/mine", icon: "heart" };
const YOU: Place = { key: "you", href: LISTENER_ACCOUNT, icon: "user" };

/** Which kinds of pool are there for somebody: the one for everybody, private ones, or both. */
export interface PoolKinds {
  hasFeed: boolean;
  hasPrivate: boolean;
}
const placesOf = ({ hasFeed, hasPrivate }: PoolKinds): Place[] => [
  ...(hasFeed ? [FEED] : []),
  ...(hasPrivate ? [PRIVATE] : []),
  INBOX,
  // What somebody kept and liked in the feed.
  ...(hasFeed ? [MINE] : []),
  YOU,
];

/** The bars of the artist app with the pool's places in them (ADR-0008). */
export function PoolNav({
  userId,
  name,
  pictureId,
  count,
  isArtist,
  kinds,
  hasArtistPage,
  hasSentToYou,
}: {
  userId: string;
  name: string;
  pictureId: string | null;
  count: InboxCount;
  isArtist: boolean;
  /** Null for an artist without a listener side, who has only the inbox here. */
  kinds: PoolKinds | null;
  hasArtistPage: boolean;
  /** The inbox then opens on the promos, its first part. */
  hasSentToYou: boolean;
}) {
  const t = useTranslations("pool.nav");
  const pathname = usePathname();
  const isActive = useIsActive();
  const hasListenerAccount = kinds !== null;
  const artistPlaces = useArtistPlaces({ hasArtistPage, hasListenerAccount });
  const inAccount = isActive(LISTENER_ACCOUNT) || isActive("/pool/security");
  const own = kinds ? placesOf(kinds) : [INBOX];
  const places = own.map(({ key, href, icon }): NavPlace => {
    const isHere = key === "feed" ? pathname === href : isActive(href);
    return {
      href: key === "inbox" && hasSentToYou ? SENT_TO_YOU : href,
      icon,
      label: t(key),
      current: isHere ? "page" : undefined,
      news:
        key === "inbox" ? (
          <InboxBadge count={count} />
        ) : key === "private" ? (
          <InboxBadge count={count} parts={["tracks"]} />
        ) : undefined,
    };
  });
  return (
    <NavBars
      userId={userId}
      label={t(kinds || !hasSentToYou ? "label" : "inbox")}
      home={own[0]?.href ?? INBOX.href}
      person={{
        name,
        pictureId,
        // An artist has the same menu on both sides.
        places: isArtist
          ? artistPlaces
          : { own: [{ href: YOU.href, icon: YOU.icon, label: t("you") }] },
      }}
      sidebar={
        <SidebarPlaces
          places={[
            ...places,
            // The two accounts under each other, as the artist app has them.
            ...(isArtist && hasListenerAccount
              ? artistPlaces.own.filter(({ href }) => href === ARTIST_ACCOUNT)
              : []),
          ]}
        />
      }
      way={isArtist ? { href: "/dashboard", icon: "disc", label: t("artist") } : undefined}
      tabs={places}
    >
      {isArtist && hasListenerAccount && inAccount ? (
        <div className="px-5 pt-4 md:hidden">
          <AccountSwitch here="listener" />
        </div>
      ) : null}
    </NavBars>
  );
}
