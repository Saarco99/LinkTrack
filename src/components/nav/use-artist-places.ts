"use client";

import { useTranslations } from "next-intl";
import type { PersonPlaces } from "./person-menu";
import { useHelpHref, useIsActive } from "./use-place";

/** An artist's menu: the same one in the artist app and in the pool. */
export function useArtistPlaces(hasArtistPage: boolean): PersonPlaces {
  const t = useTranslations("nav");
  const isActive = useIsActive();
  const helpHref = useHelpHref();
  const current = (href: string) => (isActive(href) ? "page" : undefined);
  const [account, myPage, themes] = [
    "/settings/profile",
    "/settings/artist-page",
    "/settings/appearance",
  ] as const;
  return {
    own: [
      { href: account, icon: "user", label: t("settings"), current: current(account) },
      ...(hasArtistPage
        ? [{ href: myPage, icon: "phone", label: t("myPage"), current: current(myPage) } as const]
        : []),
    ],
    themes: { href: themes, icon: "theme", label: t("allThemes"), current: current(themes) },
    help: { href: helpHref, icon: "help", label: t("help"), current: current("/help") },
  };
}
