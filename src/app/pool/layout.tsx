import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { Logo } from "@/components/brand/logo";
import { ClientMessages } from "@/components/client-messages";

/** Tracks in the pool are for signed-in listeners, never for a search engine. */
export const metadata: Metadata = { robots: { index: false, follow: false } };

const LINK =
  "inline-flex min-h-11 items-center text-sm underline-offset-4 hover:text-primary hover:underline";

/** The listener side (ADR-0007). It shows nothing personal: each page checks who is there. */
export default async function PoolLayout({ children }: LayoutProps<"/pool">) {
  const t = await getTranslations("pool.nav");
  return (
    <ClientMessages area="pool">
      <header className="border-b border-border">
        <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center gap-x-5 px-5 py-2">
          <Link href="/pool" className="tap-room me-auto">
            <Logo />
          </Link>
          <nav aria-label={t("label")} className="flex items-center gap-x-5">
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
