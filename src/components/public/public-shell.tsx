import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { Logo } from "@/components/brand/logo";
import { HearPress } from "@/components/notifications/hear-press";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { HiddenOnPersonalCopy } from "./hidden-on-personal-copy";
import { SiteThemeSwitch } from "./site-theme-switch";

export type PublicPage = "home" | "features" | "guide" | "plans";

const PAGES = [
  { key: "features", href: "/features" },
  { key: "guide", href: "/guide" },
  { key: "plans", href: "/plans" },
] as const;

/** Rows of links wrap on a phone, so on touch screens each is really 44px high. */
const ROW = "flex flex-wrap gap-x-5 gap-y-2 pointer-coarse:gap-y-0";
const ROW_LINK = "pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center";
const FOCUS = "focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none";

/** Header, footer and page width shared by the signed-out pages. */
export async function PublicShell({
  current,
  children,
}: {
  /** The page in the menu, or null for one that is not in it. */
  current: PublicPage | null;
  children: ReactNode;
}) {
  const t = await getTranslations("publicSite");
  return (
    <div className="flex flex-1 flex-col">
      <HearPress />
      <header className="border-b border-border">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-x-6 gap-y-3 px-5 py-4 md:px-10">
          <Link href="/" aria-label={t("homeLink")} className={cn("tap-room rounded-lg", FOCUS)}>
            <Logo />
          </Link>
          <div className="flex items-center gap-4 md:order-last">
            <Link
              href="/sign-in"
              className={cn(
                "inline-flex min-h-11 items-center rounded-sm text-sm underline-offset-4 hover:underline",
                FOCUS,
              )}
            >
              {t("signIn")}
            </Link>
            {/* The whole sentence would push the header onto two lines on a phone. */}
            <Link href="/sign-up" className={buttonVariants()}>
              <span className="lg:hidden">{t("signUpShort")}</span>
              <span className="max-lg:hidden">{t("signUp")}</span>
            </Link>
          </div>
          <div className="flex w-full items-center justify-between gap-x-5 md:ms-auto md:w-auto">
            <nav aria-label={t("navLabel")}>
              <ul className={ROW}>
                {PAGES.map((page) => {
                  const item = (
                    <li key={page.key}>
                      <Link
                        href={page.href}
                        aria-current={current === page.key ? "page" : undefined}
                        className={cn(
                          "font-pixel text-sm",
                          ROW_LINK,
                          FOCUS,
                          current === page.key
                            ? "text-primary"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {t(page.key)}
                      </Link>
                    </li>
                  );
                  return page.key === "plans" ? (
                    <HiddenOnPersonalCopy key={page.key}>{item}</HiddenOnPersonalCopy>
                  ) : (
                    item
                  );
                })}
              </ul>
            </nav>
            <SiteThemeSwitch
              labels={{
                toLight: t("theme.toLight"),
                toDark: t("theme.toDark"),
                nowLight: t("theme.nowLight"),
                nowDark: t("theme.nowDark"),
              }}
            />
          </div>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-5xl min-w-0 flex-1 flex-col gap-10 px-5 py-10 md:px-10">
        {children}
      </main>
      <footer className="border-t border-border">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-5 py-8 md:px-10">
          <nav aria-label={t("footerLabel")}>
            <ul className={cn(ROW, "text-sm")}>
              {PAGES.map((page) => {
                const item = (
                  <li key={page.key}>
                    <Link
                      href={page.href}
                      className={cn("text-muted-foreground hover:text-foreground", ROW_LINK, FOCUS)}
                    >
                      {t(page.key)}
                    </Link>
                  </li>
                );
                return page.key === "plans" ? (
                  <HiddenOnPersonalCopy key={page.key}>{item}</HiddenOnPersonalCopy>
                ) : (
                  item
                );
              })}
              <li>
                <Link
                  href="/privacy"
                  className={cn("text-muted-foreground hover:text-foreground", ROW_LINK, FOCUS)}
                >
                  {t("privacy")}
                </Link>
              </li>
            </ul>
          </nav>
        </div>
      </footer>
    </div>
  );
}
