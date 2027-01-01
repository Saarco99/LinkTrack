import { PressNotice } from "@/components/press-notice";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Logo } from "@/components/brand/logo";
import { ClientMessages } from "@/components/client-messages";
import { TellVisitSignedOut } from "@/components/notifications/tell-visit-signed-out";
import { PublishedLegalLinks } from "@/components/legal/published-legal-links";

const LINK =
  "text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center";

/**
 * These pages arrive in one piece. What they show depends on the instance's
 * settings (Google sign-in, email, open sign-up, published legal pages), and
 * a part that comes in later moves the field somebody is about to tap. So no
 * `<Suspense>` around such a part here or in the sign-in and sign-up pages:
 * a placeholder would only fit the instances that have it.
 */
export const instant = false;

export default async function AuthLayout({ children }: LayoutProps<"/">) {
  const t = await getTranslations("privacyPolicy");
  const tForms = await getTranslations("forms");
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-8 p-6">
      <TellVisitSignedOut />
      <Link href="/" className="tap-room self-center">
        <Logo />
      </Link>
      <PressNotice text={tForms("noAnswer")} />
      <ClientMessages area="auth">{children}</ClientMessages>
      <div className="flex flex-wrap justify-center gap-x-4 gap-y-2 pointer-coarse:gap-y-0">
        <Link href="/privacy" className={LINK}>
          {t("title")}
        </Link>
        <PublishedLegalLinks className={LINK} />
      </div>
    </main>
  );
}
