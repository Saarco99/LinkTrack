import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { Logo } from "@/components/brand/logo";
import { ClientMessages } from "@/components/client-messages";
import { requireListener } from "@/server/auth/session";
import { getActiveMembership } from "@/server/services/workspaces";

/** Tracks in the pool are for signed-in listeners, never for a search engine. */
export const metadata: Metadata = { robots: { index: false, follow: false } };

// Pages wait for the check below, so that somebody who may not be here gets
// "Page not found" and no part of the pool before it.
export const instant = false;

const LINK =
  "inline-flex min-h-11 items-center text-sm underline-offset-4 hover:text-primary hover:underline";

/** The listener side (ADR-0007). A layout is not rendered on every visit, so each page checks as well. */
export default async function PoolLayout({ children }: LayoutProps<"/pool">) {
  const { user } = await requireListener();
  const [t, membership] = await Promise.all([
    getTranslations("pool.nav"),
    getActiveMembership(user.id),
  ]);
  return (
    <ClientMessages area="pool">
      <header className="border-b border-border">
        <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center gap-x-5 px-5 py-2">
          <Link href="/pool" className="tap-room me-auto">
            <Logo />
          </Link>
          <nav aria-label={t("label")} className="flex items-center gap-x-5">
            {membership ? (
              <Link href="/dashboard" className={LINK}>
                {t("artist")}
              </Link>
            ) : null}
            <Link href="/pool/mine" className={LINK}>
              {t("mine")}
            </Link>
            <Link href="/pool/settings" className={LINK}>
              {t("settings")}
            </Link>
          </nav>
          <SignOutButton>{t("signOut")}</SignOutButton>
        </div>
      </header>
      <main className="page-enter mx-auto flex w-full max-w-3xl min-w-0 flex-1 flex-col gap-8 px-5 py-8">
        {children}
      </main>
    </ClientMessages>
  );
}
