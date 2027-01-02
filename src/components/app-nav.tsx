"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect } from "react";
// Loaded with the navigation so Chrome's install prompt is caught on any page.
import "@/components/add-to-home/home-screen-store";
import { useOptionalAppPlayer } from "@/components/audio/player-context";
import { AccountSwitch } from "@/components/nav/account-switch";
import { NavBars, SidebarPlaces, type NavPlace } from "@/components/nav/nav-bars";
import { LISTENER_ACCOUNT } from "@/components/nav/accounts";
import { useArtistPlaces } from "@/components/nav/use-artist-places";
import { useIsActive } from "@/components/nav/use-place";
import { PixelIcon, type PixelIconName } from "@/components/pixel/icons";
import { ALL_NEWS, InboxBadge } from "@/components/pool/inbox-badge";
import { UploadWidget } from "@/components/uploads/upload-widget";
import { cn } from "@/lib/utils";

type NavKey =
  | "dashboard"
  | "tracks"
  | "campaigns"
  | "sent"
  | "contacts"
  | "leaks"
  | "pool"
  | "privatePools"
  | "inbox"
  | "profile"
  | "look"
  | "artistPage"
  | "appearance"
  | "email"
  | "security"
  | "plan"
  | "admin";

const MAIN: { key: NavKey; href: string; icon: PixelIconName }[] = [
  { key: "dashboard", href: "/dashboard", icon: "home" },
  { key: "tracks", href: "/tracks", icon: "disc" },
  { key: "campaigns", href: "/campaigns", icon: "send" },
  { key: "sent", href: "/sent", icon: "inbox" },
  { key: "contacts", href: "/contacts", icon: "users" },
];
const SETTINGS: { key: NavKey; href: string; icon: PixelIconName }[] = [
  { key: "profile", href: "/settings/profile", icon: "user" },
  { key: "look", href: "/settings/look", icon: "brush" },
  { key: "email", href: "/settings/email", icon: "mail" },
  { key: "security", href: "/settings/security", icon: "shield" },
  { key: "appearance", href: "/settings/appearance", icon: "theme" },
];
// Shown only where downloads are marked. The phone's tab bar is full, so Home
// links there instead.
const LEAKS = { key: "leaks", href: "/leaks", icon: "search" } as const satisfies {
  key: NavKey;
  href: string;
  icon: PixelIconName;
};
// Shown only to accounts the track pool is there for, in one spot on every screen (ADR-0008).
const POOL = { key: "pool", href: "/pool", icon: "headphones" } as const satisfies {
  key: NavKey;
  href: string;
  icon: PixelIconName;
};
// Private pools for whoever has no feed, which has them among its places (ADR-0012).
const PRIVATE_POOLS = {
  key: "privatePools",
  href: "/pool/private",
  icon: "users",
} as const satisfies (typeof MAIN)[number];
// "Sent to you" for whoever has no pool, which has the inbox among its places (ADR-0011).
const INBOX = { key: "inbox", href: "/pool/inbox", icon: "chat" } as const satisfies {
  key: NavKey;
  href: string;
  icon: PixelIconName;
};
// Shown only to workspaces that may have a public page (ARTIST_PAGES, ADR-0010).
const ARTIST_PAGE = {
  key: "artistPage",
  href: "/settings/artist-page",
  icon: "phone",
} as const satisfies (typeof MAIN)[number];
// Shown only where plans are on (PLANS_ENABLED).
const PLAN = { key: "plan", href: "/settings/plan", icon: "gem" } as const satisfies {
  key: NavKey;
  href: string;
  icon: PixelIconName;
};
// Shown only to platform admins; /admin checks access itself on every request.
const ADMIN = { key: "admin", href: "/admin", icon: "shield" } as const satisfies {
  key: NavKey;
  href: string;
  icon: PixelIconName;
};

const TABS: { key: NavKey | "settings"; href: string; icon: PixelIconName }[] = [
  ...MAIN,
  { key: "settings", href: "/settings/profile", icon: "user" },
];

/** Pages without a tab of their own light the one they are opened from: Find the leak is under Tracks. */
const isUnderTab = (key: (typeof TABS)[number]["key"], isActive: (href: string) => boolean) =>
  key === "tracks" && isActive(LEAKS.href);

/** The navigation of the artist app. */
export function AppNav({
  userId,
  userName,
  pictureId,
  showLeaks = false,
  showPool = false,
  showPrivatePools = false,
  showInbox = false,
  hasListenerAccount = false,
  showArtistPage = false,
  showPlan = false,
  showAdmin = false,
}: {
  userId: string;
  userName: string;
  pictureId: string | null;
  showLeaks?: boolean;
  showPool?: boolean;
  showPrivatePools?: boolean;
  showInbox?: boolean;
  /** Or may have one: the page then asks who they are. */
  hasListenerAccount?: boolean;
  showArtistPage?: boolean;
  showPlan?: boolean;
  showAdmin?: boolean;
}) {
  const t = useTranslations("nav");
  const isActive = useIsActive();
  const inSettings = isActive("/settings") || isActive("/admin");
  const settingsItems = [
    ...SETTINGS,
    ...(showArtistPage ? [ARTIST_PAGE] : []),
    ...(showPlan ? [PLAN] : []),
    ...(showAdmin ? [ADMIN] : []),
  ];
  const places = useArtistPlaces({ hasArtistPage: showArtistPage, hasListenerAccount });
  const player = useOptionalAppPlayer();
  const setArtistName = player?.setArtistName;
  useEffect(() => setArtistName?.(userName), [setArtistName, userName]);
  // The first one that is there has the others among its places.
  const side = showPool ? POOL : showPrivatePools ? PRIVATE_POOLS : showInbox ? INBOX : undefined;
  const placeOf = ({ key, href, icon }: (typeof MAIN)[number]): NavPlace => ({
    href,
    icon,
    label: t(key),
    current: isActive(href) ? "page" : undefined,
  });

  return (
    <>
      <NavBars
        userId={userId}
        label={t("label")}
        home="/dashboard"
        person={{ name: userName, pictureId, places }}
        sidebar={
          <>
            <SidebarPlaces places={[...MAIN, ...(showLeaks ? [LEAKS] : [])].map(placeOf)} />
            <div className="flex flex-col gap-1">
              <p className="px-3 pb-1 font-pixel text-xs tracking-wider text-signal/80 uppercase">
                {t("settings")}
              </p>
              <SidebarPlaces
                places={[
                  ...settingsItems.map(placeOf),
                  ...places.own.filter(({ href }) => href === LISTENER_ACCOUNT),
                ]}
              />
            </div>
          </>
        }
        way={side && { ...placeOf(side), news: <InboxBadge parts={ALL_NEWS} /> }}
        tabs={TABS.map(({ key, href, icon }) => {
          const here = key === "settings" ? inSettings : isActive(href);
          return {
            href,
            icon,
            label: t(key),
            current: here ? "page" : isUnderTab(key, isActive) ? "true" : undefined,
          };
        })}
      >
        {/* Phones: it scrolls away with the page, so the choices under it get the screen. */}
        {inSettings ? (
          <div className="flex flex-col gap-3 px-5 pt-4 md:hidden">
            {hasListenerAccount ? <AccountSwitch here="artist" /> : null}
            <nav aria-label={t("settings")}>
              <ul
                className={cn(
                  "grid gap-2",
                  settingsItems.length === 4 ? "grid-cols-4" : "grid-cols-3",
                )}
              >
                {settingsItems.map((item) => {
                  const active = isActive(item.href);
                  return (
                    <li key={item.key}>
                      <Link
                        href={item.href}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "flex h-full min-h-11 items-center justify-center gap-2 pixel-box border px-2 py-1.5 font-pixel text-xs",
                          "focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                          active
                            ? "bg-signal/15 text-signal"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        <PixelIcon name={item.icon} className="shrink-0" />
                        {t(item.key)}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </nav>
          </div>
        ) : null}
      </NavBars>
      <UploadWidget userId={userId} />
    </>
  );
}
