"use client";

import { Menu } from "@base-ui/react/menu";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { ArtistAvatar } from "@/components/artist-avatar";
import { PixelIcon, type PixelIconName } from "@/components/pixel/icons";
import { cn } from "@/lib/utils";
import type { AppTheme } from "@/server/domain/app-theme";
import { SCHEME_THEMES } from "@/server/domain/site-theme";
import type { NavPlace } from "./nav-bars";
import type { QuickTheme } from "./use-quick-theme";

/** What the menu behind somebody's picture has for them. */
export interface PersonPlaces {
  /** Their account, and what else is theirs. */
  own: NavPlace[];
  /** The page with every theme. A listener has none. */
  themes?: NavPlace;
  /** Help is a page of the artist app, so a listener has none. */
  help?: NavPlace;
}

const ITEM =
  "flex min-h-9 cursor-pointer items-center gap-3 px-3 py-2 font-pixel text-sm outline-none select-none pointer-coarse:min-h-11 data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:opacity-50";

function Line() {
  return <Menu.Separator className="my-1 h-px bg-border" />;
}

function PlaceItem({ place }: { place: NavPlace }) {
  return (
    <Menu.LinkItem
      closeOnClick
      aria-current={place.current}
      className={ITEM}
      render={<Link href={place.href} />}
    >
      <PixelIcon name={place.icon} className="shrink-0" />
      {place.label}
    </Menu.LinkItem>
  );
}

function ThemeItem({ theme, icon, label }: { theme: string; icon: PixelIconName; label: string }) {
  return (
    <Menu.RadioItem value={theme} className={ITEM}>
      <PixelIcon name={icon} className="shrink-0" />
      <span className="min-w-0 flex-1">{label}</span>
      <Menu.RadioItemIndicator className="shrink-0">
        <PixelIcon name="check" />
      </Menu.RadioItemIndicator>
    </Menu.RadioItem>
  );
}

/**
 * Somebody's picture as a button, and behind it what is theirs: the account,
 * the theme, Help and signing out. It hangs under the top bar of a phone, and
 * stands on the end of the sidebar.
 */
export function PersonMenu({
  name,
  pictureId,
  places,
  theme,
  onSignOut,
  isSigningOut,
  inSidebar = false,
  className,
}: {
  name: string;
  pictureId: string | null;
  places: PersonPlaces;
  theme: QuickTheme;
  onSignOut: () => void;
  isSigningOut: boolean;
  /** With the name beside the picture, and the menu upwards. */
  inSidebar?: boolean;
  className?: string;
}) {
  const t = useTranslations("nav");
  const tThemes = useTranslations("appearance.themes");
  return (
    <Menu.Root onOpenChange={(isOpen) => (isOpen ? theme.look() : null)}>
      <Menu.Trigger
        aria-label={t("menuOf", { name })}
        aria-busy={isSigningOut}
        className={cn("cursor-pointer aria-busy:opacity-50", className)}
      >
        <ArtistAvatar name={name} pictureId={pictureId} size="sm" />
        {inSidebar ? (
          <>
            <span className="min-w-0 flex-1 truncate text-start text-sm">{name}</span>
            <PixelIcon name="more" className="shrink-0 text-muted-foreground" />
          </>
        ) : null}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner
          side={inSidebar ? "top" : "bottom"}
          align={inSidebar ? "start" : "end"}
          sideOffset={8}
          collisionPadding={8}
          // Over the bars, and under the line that says that the server did not answer.
          className="z-50 outline-none"
        >
          <Menu.Popup className="animate-rise max-h-(--available-height) w-60 max-w-(--available-width) overflow-y-auto overscroll-contain pixel-box border bg-popover py-1 text-popover-foreground outline-none">
            <Menu.Group>
              {/* In the sidebar the name stands right under it. */}
              <Menu.GroupLabel
                className={cn(
                  "truncate px-3 py-2 text-sm text-muted-foreground",
                  inSidebar && "sr-only",
                )}
              >
                {name}
              </Menu.GroupLabel>
              {places.own.map((place) => (
                <PlaceItem key={place.href} place={place} />
              ))}
            </Menu.Group>
            <Line />
            <Menu.RadioGroup
              value={theme.picked}
              onValueChange={(theirs: AppTheme | null) => (theirs ? theme.choose(theirs) : null)}
            >
              <Menu.GroupLabel className="sr-only">{t("theme")}</Menu.GroupLabel>
              <ThemeItem theme={SCHEME_THEMES.light} icon="sun" label={t("light")} />
              <ThemeItem theme={SCHEME_THEMES.dark} icon="moon" label={t("dark")} />
              {theme.other === null ? null : (
                <ThemeItem
                  theme={theme.other}
                  icon="brush"
                  label={tThemes(`${theme.other}.name`)}
                />
              )}
            </Menu.RadioGroup>
            {places.themes ? <PlaceItem place={places.themes} /> : null}
            <Line />
            {places.help ? <PlaceItem place={places.help} /> : null}
            <Menu.Item className={ITEM} disabled={isSigningOut} onClick={onSignOut}>
              <PixelIcon name="logout" className="shrink-0" />
              {t("signOut")}
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
