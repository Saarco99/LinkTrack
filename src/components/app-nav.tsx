"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState, type ReactNode } from "react";
import { AlertDialog } from "@base-ui/react/alert-dialog";
// Loaded with the navigation so Chrome's install prompt is caught on any page.
import "@/components/add-to-home/home-screen-store";
import { ArtistAvatar } from "@/components/artist-avatar";
import { useOptionalAppPlayer } from "@/components/audio/player-context";
import { tellTabsSignedOut, useOneAccount } from "@/components/auth/use-one-account";
import { Logo } from "@/components/brand/logo";
import { PixelIcon, type PixelIconName } from "@/components/pixel/icons";
import { InboxBadge } from "@/components/pool/inbox-badge";
import { UploadWidget } from "@/components/uploads/upload-widget";
import { uploads } from "@/components/uploads/uploads";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";
import { loadPage } from "@/lib/full-page-load";
import {
  askAboutUnsavedWork,
  forgetEverythingUnsaved,
  hasUnsavedWork,
  keepsTypedText,
} from "@/lib/unsaved-work";
import { cn } from "@/lib/utils";

type NavKey =
  | "dashboard"
  | "tracks"
  | "campaigns"
  | "sent"
  | "contacts"
  | "leaks"
  | "pool"
  | "profile"
  | "look"
  | "appearance"
  | "email"
  | "security"
  | "plan"
  | "admin"
  | "help";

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
// Shown only to accounts the track pool is there for, next to Help on every screen (ADR-0008).
const POOL = { key: "pool", href: "/pool", icon: "headphones" } as const satisfies {
  key: NavKey;
  href: string;
  icon: PixelIconName;
};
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
const HELP = { key: "help", href: "/help", icon: "help" } as const satisfies (typeof MAIN)[number];

const TABS: { key: NavKey | "settings"; href: string; icon: PixelIconName }[] = [
  ...MAIN,
  { key: "settings", href: "/settings/profile", icon: "user" },
];

function useIsActive() {
  const pathname = usePathname();
  return (href: string) => pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * Help remembers the page it was opened from (the path only), so "Report a
 * problem" can fill it in.
 */
function useHelpHref() {
  const pathname = usePathname();
  if (pathname === HELP.href || pathname.startsWith(`${HELP.href}/`)) return HELP.href;
  return `${HELP.href}?${new URLSearchParams({ from: pathname }).toString()}`;
}

/** What signing out would end or lose, which it asks about first. */
type LosesOnSignOut = "text" | "typed" | "upload";

function useSignOut() {
  const [pending, setPending] = useState(false);
  const [asking, setAsking] = useState<LosesOnSignOut | null>(null);
  const signOutNow = async () => {
    setAsking(null);
    setPending(true);
    uploads.stopAll();
    forgetEverythingUnsaved();
    await authClient.signOut();
    tellTabsSignedOut();
    loadPage("/sign-in");
  };
  const signOut = () => {
    if (hasUnsavedWork()) {
      askAboutUnsavedWork();
      setAsking("text");
    }
    // Back leaves a typed message in this tab without a question; this would delete it.
    else if (keepsTypedText()) setAsking("typed");
    else if (uploads.isBusy()) setAsking("upload");
    else void signOutNow();
  };
  /** The answer to one question may lead to the other. */
  const leave = () => {
    if (asking !== "upload" && uploads.isBusy()) setAsking("upload");
    else void signOutNow();
  };
  return { signOut, pending, asking, setAsking, leave };
}

function SignOutQuestion({
  about,
  onStay,
  onLeave,
}: {
  about: LosesOnSignOut | null;
  onStay: () => void;
  onLeave: () => void;
}) {
  const tUpload = useTranslations("uploads.signOut");
  const tText = useTranslations("campaigns.leave");
  const words =
    about === "text" || about === "typed"
      ? {
          title: tText("title"),
          text: tText(about === "typed" ? "typedMessage" : "description"),
          stay: tText("stay"),
          leave: tText("leave"),
        }
      : {
          title: tUpload("title"),
          text: tUpload("text"),
          stay: tUpload("stay"),
          leave: tUpload("leave"),
        };
  return (
    <AlertDialog.Root open={about !== null} onOpenChange={(open) => (open ? null : onStay())}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="fixed inset-0 z-40 bg-black/70 motion-safe:animate-in motion-safe:fade-in" />
        <AlertDialog.Popup className="animate-rise fixed inset-x-4 top-1/2 z-50 mx-auto flex max-h-[calc(100dvh-2rem)] max-w-lg -translate-y-1/2 flex-col gap-4 overflow-y-auto pixel-box border bg-card p-5 text-card-foreground">
          <AlertDialog.Title className="font-pixel text-xl">{words.title}</AlertDialog.Title>
          <AlertDialog.Description className="text-sm text-muted-foreground">
            {words.text}
          </AlertDialog.Description>
          <div className="flex flex-wrap justify-end gap-2">
            <AlertDialog.Close render={<Button variant="outline" />}>
              {words.stay}
            </AlertDialog.Close>
            <Button variant="destructive" onClick={onLeave}>
              {words.leave}
            </Button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

function SidebarLink({
  item,
  active,
  children,
}: {
  item: (typeof MAIN)[number];
  active: boolean;
  children?: ReactNode;
}) {
  const t = useTranslations("nav");
  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "group relative flex items-center gap-3 px-3 py-2 font-pixel text-sm transition-colors active:bg-sidebar-accent",
        "focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
        active
          ? "bg-sidebar-accent text-foreground before:absolute before:inset-y-2 before:start-0 before:w-0.5 before:rounded-full before:bg-primary"
          : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground",
      )}
    >
      <PixelIcon
        name={item.icon}
        className={cn(
          active
            ? "animate-hop text-primary"
            : "motion-safe:transition-transform motion-safe:group-hover:-translate-y-0.5",
        )}
      />
      {t(item.key)}
      {children}
    </Link>
  );
}

/** Pages without a tab of their own light the one they are opened from: Find the leak is under Tracks. */
const isUnderTab = (key: (typeof TABS)[number]["key"], isActive: (href: string) => boolean) =>
  key === "tracks" && isActive(LEAKS.href);

/** The left sidebar on wide screens; on phones, a top bar and a bottom tab bar. */
export function AppNav({
  userId,
  userName,
  pictureId,
  showLeaks = false,
  showPool = false,
  showPlan = false,
  showAdmin = false,
}: {
  userId: string;
  userName: string;
  pictureId: string | null;
  showLeaks?: boolean;
  showPool?: boolean;
  showPlan?: boolean;
  showAdmin?: boolean;
}) {
  const t = useTranslations("nav");
  const isActive = useIsActive();
  const inSettings = isActive("/settings") || isActive("/admin");
  const mainItems = [...MAIN, ...(showLeaks ? [LEAKS] : [])];
  const settingsItems = [...SETTINGS, ...(showPlan ? [PLAN] : []), ...(showAdmin ? [ADMIN] : [])];
  useOneAccount(userId);
  const { signOut, pending, asking, setAsking, leave } = useSignOut();
  const helpHref = useHelpHref();
  const player = useOptionalAppPlayer();
  const setArtistName = player?.setArtistName;
  useEffect(() => setArtistName?.(userName), [setArtistName, userName]);

  return (
    <>
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col gap-6 border-e border-sidebar-border bg-sidebar px-3 py-5 md:flex">
        <Link
          href="/dashboard"
          className="rounded-lg px-3 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <Logo />
        </Link>
        <nav
          aria-label={t("label")}
          className="-m-1 flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-1 pb-[calc(var(--upload-space,0px)+0.25rem)]"
        >
          <ul className="flex flex-col gap-1">
            {mainItems.map((item) => (
              <li key={item.key}>
                <SidebarLink item={item} active={isActive(item.href)} />
              </li>
            ))}
          </ul>
          <div className="flex flex-col gap-1">
            <p className="px-3 pb-1 font-pixel text-xs tracking-wider text-signal/80 uppercase">
              {t("settings")}
            </p>
            <ul className="flex flex-col gap-1">
              {settingsItems.map((item) => (
                <li key={item.key}>
                  <SidebarLink item={item} active={isActive(item.href)} />
                </li>
              ))}
            </ul>
          </div>
          <ul className="flex flex-col gap-1">
            {showPool ? (
              <li>
                <SidebarLink item={POOL} active={false}>
                  <InboxBadge />
                </SidebarLink>
              </li>
            ) : null}
            <li>
              <SidebarLink item={{ ...HELP, href: helpHref }} active={isActive(HELP.href)} />
            </li>
          </ul>
        </nav>
        <div className="flex items-center gap-2 border-t border-sidebar-border px-3 pt-4">
          <Link
            href="/settings/profile"
            className="flex min-w-0 flex-1 items-center gap-2 rounded-lg focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            <ArtistAvatar name={userName} pictureId={pictureId} size="sm" />
            <span className="min-w-0 flex-1 truncate text-sm">{userName}</span>
          </Link>
          <button
            type="button"
            onClick={signOut}
            disabled={pending}
            aria-label={t("signOut")}
            title={t("signOut")}
            className="grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-sidebar-accent hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-50"
          >
            <PixelIcon name="logout" />
          </button>
        </div>
      </aside>

      <header className="sticky top-0 z-20 border-b border-sidebar-border bg-sidebar/95 backdrop-blur md:hidden">
        <div className="flex items-center justify-between px-3 py-3 min-[22.5rem]:px-4">
          <Link
            href="/dashboard"
            className="tap-room focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            <Logo />
          </Link>
          <div className="flex items-center gap-1 pointer-coarse:*:size-11">
            {showPool ? (
              <Link
                href={POOL.href}
                title={t("pool")}
                className="relative grid size-10 place-items-center text-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                <PixelIcon name={POOL.icon} />
                <span className="sr-only">{t("pool")}</span>
                <span className="absolute end-0 top-0">
                  <InboxBadge />
                </span>
              </Link>
            ) : null}
            <Link
              href={helpHref}
              aria-label={t("help")}
              title={t("help")}
              aria-current={isActive(HELP.href) ? "page" : undefined}
              className={cn(
                "grid size-10 place-items-center hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                isActive(HELP.href) ? "text-primary" : "text-muted-foreground",
              )}
            >
              <PixelIcon name="help" />
            </Link>
            <Link
              href="/settings/profile"
              title={userName}
              className="grid size-10 place-items-center focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <ArtistAvatar name={userName} pictureId={pictureId} size="sm" />
            </Link>
            <button
              type="button"
              onClick={signOut}
              disabled={pending}
              aria-label={t("signOut")}
              title={t("signOut")}
              className="grid size-10 place-items-center text-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-50"
            >
              <PixelIcon name="logout" />
            </button>
          </div>
        </div>
      </header>

      {/* Phones: it scrolls away with the page, so the choices under it get the screen. */}
      {inSettings ? (
        <nav aria-label={t("settings")} className="px-5 pt-4 md:hidden">
          <ul
            className={cn("grid gap-2", settingsItems.length === 4 ? "grid-cols-4" : "grid-cols-3")}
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
      ) : null}

      {/* Phones: a tab bar within thumb reach, like a native app. */}
      <nav
        aria-label={t("label")}
        className="fixed inset-x-0 bottom-0 z-20 border-t border-sidebar-border bg-sidebar/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
      >
        <ul className="grid grid-cols-6">
          {TABS.map((item) => {
            const here = item.key === "settings" ? inSettings : isActive(item.href);
            const active = here || isUnderTab(item.key, isActive);
            return (
              <li key={item.key}>
                <Link
                  href={item.href}
                  aria-current={here ? "page" : active ? "true" : undefined}
                  className={cn(
                    "group relative flex min-h-11 flex-col items-center gap-1.5 py-2.5 font-pixel text-[0.65rem] leading-none [-webkit-tap-highlight-color:transparent] active:bg-sidebar-accent",
                    "focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none focus-visible:ring-inset",
                    active
                      ? "text-primary before:absolute before:inset-x-4 before:top-0 before:h-0.5 before:bg-primary"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <PixelIcon
                    name={item.icon}
                    className={cn(
                      "size-5 motion-safe:group-active:scale-90",
                      active && "animate-hop",
                    )}
                  />
                  {t(item.key)}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <UploadWidget userId={userId} />
      <SignOutQuestion about={asking} onStay={() => setAsking(null)} onLeave={leave} />
    </>
  );
}
