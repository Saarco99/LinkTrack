"use client";

import { useTranslations } from "next-intl";
import { ACCOUNTS } from "./accounts";
import type { NavPlace } from "./nav-bars";
import type { PersonPlaces } from "./person-menu";
import { useHelpHref, useIsActive } from "./use-place";

/** An artist's menu: the same one in the artist app and in the pool. */
export function useArtistPlaces({
  hasArtistPage,
  hasListenerAccount,
}: {
  hasArtistPage: boolean;
  hasListenerAccount: boolean;
}): PersonPlaces {
  const t = useTranslations("nav");
  const isActive = useIsActive();
  const helpHref = useHelpHref();
  const current = (href: string) => (isActive(href) ? "page" : undefined);
  const [myPage, themes] = ["/settings/artist-page", "/settings/appearance"] as const;
  return {
    own: [
      ...ACCOUNTS.filter(({ key }) => key === "artist" || hasListenerAccount).map(
        ({ key, href, icon }): NavPlace => ({
          href,
          icon,
          // One account needs no name of its own.
          label: hasListenerAccount ? t(`accounts.${key}.name`) : t("settings"),
          current: current(href),
        }),
      ),
      ...(hasArtistPage
        ? [{ href: myPage, icon: "phone", label: t("myPage"), current: current(myPage) } as const]
        : []),
    ],
    themes: { href: themes, icon: "theme", label: t("allThemes"), current: current(themes) },
    help: { href: helpHref, icon: "help", label: t("help"), current: current("/help") },
  };
}
