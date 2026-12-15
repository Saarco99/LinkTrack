"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Logo, LogoMark } from "@/components/brand/logo";
import { PixelIcon, type PixelIconName } from "@/components/pixel/icons";
import { authClient } from "@/lib/auth-client";
import { cn } from "@/lib/utils";

type NavKey = "dashboard" | "tracks" | "campaigns" | "contacts" | "profile" | "email" | "security";

const MAIN: { key: NavKey; href: string; icon: PixelIconName }[] = [
  { key: "dashboard", href: "/dashboard", icon: "home" },
  { key: "tracks", href: "/tracks", icon: "disc" },
  { key: "campaigns", href: "/campaigns", icon: "send" },
  { key: "contacts", href: "/contacts", icon: "users" },
];
const SETTINGS: { key: NavKey; href: string; icon: PixelIconName }[] = [
  { key: "profile", href: "/settings/profile", icon: "user" },
  { key: "email", href: "/settings/email", icon: "mail" },
  { key: "security", href: "/settings/security", icon: "shield" },
];

function useIsActive() {
  const pathname = usePathname();
  return (href: string) => pathname === href || pathname.startsWith(`${href}/`);
}

function useSignOut() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const signOut = async () => {
    setPending(true);
    await authClient.signOut();
    router.push("/sign-in");
    router.refresh();
  };
  return { signOut, pending };
}

function SidebarLink({ item, active }: { item: (typeof MAIN)[number]; active: boolean }) {
  const t = useTranslations("nav");
  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "relative flex items-center gap-3 px-3 py-2 font-pixel text-sm transition-colors",
        "focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
        active
          ? "bg-sidebar-accent text-foreground before:absolute before:inset-y-2 before:start-0 before:w-0.5 before:rounded-full before:bg-primary"
          : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground",
      )}
    >
      <PixelIcon name={item.icon} className={cn(active && "text-primary")} />
      {t(item.key)}
    </Link>
  );
}

/** The left sidebar on wide screens, and a top bar with a scrolling row of links on phones. */
export function AppNav({ userName }: { userName: string }) {
  const t = useTranslations("nav");
  const isActive = useIsActive();
  const { signOut, pending } = useSignOut();

  return (
    <>
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col gap-6 border-e border-sidebar-border bg-sidebar px-3 py-5 md:flex">
        <Link
          href="/dashboard"
          className="rounded-lg px-3 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <Logo />
        </Link>
        <nav aria-label={t("label")} className="flex flex-1 flex-col gap-6">
          <ul className="flex flex-col gap-1">
            {MAIN.map((item) => (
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
              {SETTINGS.map((item) => (
                <li key={item.key}>
                  <SidebarLink item={item} active={isActive(item.href)} />
                </li>
              ))}
            </ul>
          </div>
        </nav>
        <div className="flex items-center gap-2 border-t border-sidebar-border px-3 pt-4">
          <span
            aria-hidden
            className="grid size-8 shrink-0 place-items-center rounded-full bg-secondary text-xs font-semibold"
          >
            {userName.trim().charAt(0).toUpperCase() || "?"}
          </span>
          <span className="min-w-0 flex-1 truncate text-sm">{userName}</span>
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

      <header className="sticky top-0 z-10 flex flex-col gap-2 border-b border-sidebar-border bg-sidebar/95 px-4 pt-3 backdrop-blur md:hidden">
        <div className="flex items-center justify-between">
          <Link href="/dashboard">
            <LogoMark />
            <span className="sr-only">LinkTrack</span>
          </Link>
          <button
            type="button"
            onClick={signOut}
            disabled={pending}
            className="text-sm text-muted-foreground hover:text-foreground"
          >
            {t("signOut")}
          </button>
        </div>
        <nav aria-label={t("label")} className="-mx-4 overflow-x-auto px-4">
          <ul className="flex gap-1 pb-2">
            {[...MAIN, ...SETTINGS].map((item) => {
              const active = isActive(item.href);
              return (
                <li key={item.key}>
                  <Link
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "block rounded-full px-3 py-1.5 text-sm whitespace-nowrap",
                      active
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {t(item.key)}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </header>
    </>
  );
}
