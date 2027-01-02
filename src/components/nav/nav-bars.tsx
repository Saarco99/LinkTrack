"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useSignOut } from "@/components/auth/sign-out";
import { useOneAccount } from "@/components/auth/use-one-account";
import { Logo } from "@/components/brand/logo";
import { PixelIcon, type PixelIconName } from "@/components/pixel/icons";
import { cn } from "@/lib/utils";
import { PersonMenu, type PersonPlaces } from "./person-menu";
import { useQuickTheme } from "./use-quick-theme";

export interface NavPlace {
  href: string;
  icon: PixelIconName;
  label: string;
  /** "page" for the page itself, "true" for one that it stands for. */
  current?: "page" | "true" | undefined;
  /** The number of new things there. */
  news?: ReactNode;
}

const FOCUS = "focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none";
const BAR_BUTTON = cn(
  "relative grid size-10 place-items-center hover:text-foreground pointer-coarse:size-11",
  FOCUS,
);
const SIDEBAR = "border-e border-sidebar-border bg-sidebar px-3 py-5";
const PHONE_LOGO = "gap-1.5 min-[22.5rem]:gap-2.5";
const TOP_BAR = "h-(--top-bar) border-b border-sidebar-border";
const TAB_BAR =
  "fixed inset-x-0 bottom-0 z-20 h-(--tab-bar) border-t border-sidebar-border md:hidden";

function SidebarLink({ place }: { place: NavPlace }) {
  const active = place.current !== undefined;
  return (
    <Link
      href={place.href}
      aria-current={place.current}
      className={cn(
        "group relative flex items-center gap-3 px-3 py-2 font-pixel text-sm transition-colors active:bg-sidebar-accent",
        FOCUS,
        active
          ? "bg-sidebar-accent text-foreground before:absolute before:inset-y-2 before:start-0 before:w-0.5 before:rounded-full before:bg-primary"
          : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground",
      )}
    >
      <PixelIcon
        name={place.icon}
        className={cn(
          active
            ? "animate-hop text-primary"
            : "motion-safe:transition-transform motion-safe:group-hover:-translate-y-0.5",
        )}
      />
      {place.label}
      {place.news}
    </Link>
  );
}

/** Some places under each other in the sidebar. */
export function SidebarPlaces({ places, className }: { places: NavPlace[]; className?: string }) {
  return (
    <ul className={cn("flex flex-col gap-1", className)}>
      {places.map((place) => (
        <li key={place.icon + place.label}>
          <SidebarLink place={place} />
        </li>
      ))}
    </ul>
  );
}

function TabLink({ place }: { place: NavPlace }) {
  const active = place.current !== undefined;
  return (
    <Link
      href={place.href}
      aria-current={place.current}
      className={cn(
        "group relative flex min-h-11 flex-col items-center gap-1.5 px-1 py-2.5 font-pixel text-[0.65rem] leading-none [-webkit-tap-highlight-color:transparent] active:bg-sidebar-accent",
        FOCUS,
        "focus-visible:ring-inset",
        active
          ? "text-primary before:absolute before:inset-x-4 before:top-0 before:h-0.5 before:bg-primary"
          : "text-muted-foreground hover:text-foreground",
      )}
    >
      <PixelIcon
        name={place.icon}
        className={cn("size-5 motion-safe:group-active:scale-90", active && "animate-hop")}
      />
      {place.label}
      {place.news ? <span className="absolute start-1/2 top-1 ms-2">{place.news}</span> : null}
    </Link>
  );
}

/** The same bars while it is not known yet who is signed in: nothing jumps when they come. */
export function NavBarsWaiting() {
  return (
    <div aria-hidden className="contents">
      <div className={cn(SIDEBAR, "hidden w-(--side-bar) shrink-0 md:block")}>
        <Logo className="px-3" />
      </div>
      <div
        className={cn(
          TOP_BAR,
          "flex shrink-0 items-center bg-sidebar px-3 min-[22.5rem]:px-4 md:hidden",
        )}
      >
        <Logo className={PHONE_LOGO} />
      </div>
      <div className={cn(TAB_BAR, "bg-sidebar")} />
    </div>
  );
}

/**
 * The bars of every signed-in page: the left sidebar on wide screens; on
 * phones, a top bar and a tab bar at the bottom. The artist app and the pool
 * put their places in them, and nothing else changes on the way between the
 * two. Their sizes are in globals.css, for what fills the rest of the screen.
 */
export function NavBars({
  userId,
  label,
  home,
  person,
  sidebar,
  way,
  tabs,
  children,
}: {
  userId: string;
  /** What the navigation is called for a screen reader. */
  label: string;
  /** Where the logo leads. */
  home: string;
  person: { name: string; pictureId: string | null; places: PersonPlaces };
  sidebar: ReactNode;
  /** The way to the other side: the pool, or back to the artist app. */
  way?: NavPlace | undefined;
  tabs: NavPlace[];
  /** Between the top bar and the page, on a phone. */
  children?: ReactNode;
}) {
  useOneAccount(userId);
  const { signOut, pending, question } = useSignOut();
  const { theme, stylesheet } = useQuickTheme();
  const menu = { ...person, theme, onSignOut: signOut, isSigningOut: pending };
  const ways = [...(way ? [way] : []), ...(person.places.help ? [person.places.help] : [])];

  return (
    <>
      <aside
        className={cn(
          SIDEBAR,
          "sticky top-0 hidden h-dvh w-(--side-bar) shrink-0 flex-col gap-6 md:flex",
        )}
      >
        <Link href={home} className={cn("rounded-lg px-3", FOCUS)}>
          <Logo />
        </Link>
        <nav
          aria-label={label}
          className="-m-1 flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-1 pb-[calc(var(--upload-space,0px)+0.25rem)]"
        >
          {sidebar}
          {/* At the end of every sidebar, so the way to the other side stays in one spot. */}
          <SidebarPlaces places={ways} className="mt-auto" />
        </nav>
        <div className="border-t border-sidebar-border pt-3">
          <PersonMenu
            {...menu}
            inSidebar
            className={cn(
              "flex w-full items-center gap-2 rounded-lg px-3 py-1.5 hover:bg-sidebar-accent data-popup-open:bg-sidebar-accent pointer-coarse:min-h-11",
              FOCUS,
            )}
          />
        </div>
      </aside>

      <header className={cn(TOP_BAR, "sticky top-0 z-20 bg-sidebar/95 backdrop-blur md:hidden")}>
        <div className="flex h-full items-center justify-between px-3 min-[22.5rem]:px-4">
          <Link href={home} className={cn("tap-room", FOCUS)}>
            <Logo className={PHONE_LOGO} />
          </Link>
          <div className="flex items-center gap-2">
            {way ? (
              <Link
                href={way.href}
                title={way.label}
                aria-current={way.current}
                className={cn(BAR_BUTTON, way.current ? "text-primary" : "text-muted-foreground")}
              >
                <PixelIcon name={way.icon} />
                <span className="sr-only">{way.label}</span>
                {way.news ? <span className="absolute end-0 top-0">{way.news}</span> : null}
              </Link>
            ) : null}
            <PersonMenu {...menu} className={BAR_BUTTON} />
          </div>
        </div>
      </header>

      {children}

      {/* Phones: a tab bar within thumb reach, like a native app. */}
      <nav
        aria-label={label}
        data-tab-bar
        className={cn(TAB_BAR, "bg-sidebar/95 pb-[env(safe-area-inset-bottom)] backdrop-blur")}
      >
        {/* Few places give a long name its room. Many share the screen, also with large text. */}
        <ul
          className={cn(
            "grid grid-flow-col",
            tabs.length > 5 ? "auto-cols-fr" : "auto-cols-[minmax(max-content,1fr)]",
          )}
        >
          {tabs.map((place) => (
            <li key={place.href}>
              <TabLink place={place} />
            </li>
          ))}
        </ul>
      </nav>

      {question}
      {stylesheet}
    </>
  );
}
