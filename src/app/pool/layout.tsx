import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { Logo } from "@/components/brand/logo";
import { ClientMessages } from "@/components/client-messages";
import { InboxBadge } from "@/components/pool/inbox-badge";
import { cn } from "@/lib/utils";
import { requireInbox } from "@/server/auth/session";
import { countNew } from "@/server/services/pool-news";

/** Tracks in the pool are for signed-in listeners, never for a search engine. */
export const metadata: Metadata = { robots: { index: false, follow: false } };

// Pages wait for the check below, so that somebody who may not be here gets
// "Page not found" and no part of the pool before it.
export const instant = false;

const LINK =
  "inline-flex min-h-11 items-center text-sm underline-offset-4 hover:text-primary hover:underline";

/**
 * The listener side (ADR-0007), and the inbox, which an artist has without it.
 * A layout is not rendered on every visit, so each page checks as well.
 */
export default async function PoolLayout({ children }: LayoutProps<"/pool">) {
  const { user, workspaceId, listener } = await requireInbox();
  const [t, count] = await Promise.all([
    getTranslations("pool.nav"),
    countNew({ userId: user.id, workspaceId }),
  ]);
  return (
    <ClientMessages area="pool">
      <header className="border-b border-border">
        <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center gap-x-5 px-5 py-2">
          <Link href={listener ? "/pool" : "/dashboard"} className="tap-room me-auto">
            <Logo />
          </Link>
          <nav aria-label={t("label")} className="flex flex-wrap items-center gap-x-5">
            {workspaceId ? (
              <Link href="/dashboard" className={LINK}>
                {t("artist")}
              </Link>
            ) : null}
            <Link href="/pool/inbox" className={cn(LINK, "gap-1.5")}>
              {t("inbox")}
              <InboxBadge count={count} />
            </Link>
            {listener ? (
              <>
                <Link href="/pool/mine" className={LINK}>
                  {t("mine")}
                </Link>
                <Link href="/pool/settings" className={LINK}>
                  {t("settings")}
                </Link>
              </>
            ) : null}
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
