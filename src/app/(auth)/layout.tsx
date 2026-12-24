import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Logo } from "@/components/brand/logo";
import { ClientMessages } from "@/components/client-messages";
import { PublishedLegalLinks } from "@/components/legal/published-legal-links";

const LINK =
  "text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline";

export default async function AuthLayout({ children }: LayoutProps<"/">) {
  const t = await getTranslations("privacyPolicy");
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-8 p-6">
      <Link href="/" className="self-center">
        <Logo />
      </Link>
      <ClientMessages area="auth">{children}</ClientMessages>
      <div className="flex flex-wrap justify-center gap-x-4 gap-y-2">
        <Link href="/privacy" className={LINK}>
          {t("title")}
        </Link>
        <Suspense fallback={null}>
          <PublishedLegalLinks className={LINK} />
        </Suspense>
      </div>
    </main>
  );
}
