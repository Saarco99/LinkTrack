import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { SignOutButton } from "@/components/auth/sign-out-button";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const t = await getTranslations("nav");
  return (
    <div className="flex flex-1 flex-col">
      <header className="border-b border-border">
        <div className="mx-auto flex w-full max-w-5xl items-center gap-6 px-6 py-3">
          <Link href="/dashboard" className="font-semibold">
            LinkTrack
          </Link>
          <nav aria-label={t("label")} className="flex flex-1 items-center gap-4 text-sm">
            <Link href="/dashboard" className="text-muted-foreground hover:text-foreground">
              {t("dashboard")}
            </Link>
            <Link href="/campaigns" className="text-muted-foreground hover:text-foreground">
              {t("campaigns")}
            </Link>
            <Link href="/tracks" className="text-muted-foreground hover:text-foreground">
              {t("tracks")}
            </Link>
            <Link href="/contacts" className="text-muted-foreground hover:text-foreground">
              {t("contacts")}
            </Link>
            <Link href="/settings/profile" className="text-muted-foreground hover:text-foreground">
              {t("profile")}
            </Link>
            <Link href="/settings/email" className="text-muted-foreground hover:text-foreground">
              {t("email")}
            </Link>
            <Link href="/settings/security" className="text-muted-foreground hover:text-foreground">
              {t("security")}
            </Link>
          </nav>
          <SignOutButton>{t("signOut")}</SignOutButton>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-6 py-8">
        {children}
      </main>
    </div>
  );
}
