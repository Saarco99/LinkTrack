import { connection } from "next/server";
import { getTranslations } from "next-intl/server";
import { Logo } from "@/components/brand/logo";
import { ClientMessages } from "@/components/client-messages";
import { PublishedLegalLinks } from "@/components/legal/published-legal-links";
import { HearPress } from "@/components/notifications/hear-press";
import { PressNotice } from "@/components/press-notice";

/** No static shell: the proxy gives every request its own CSP nonce, as for listening pages. */
export const instant = false;

const LINK =
  "text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center";

export default async function JoinLayout({ children }: LayoutProps<"/join/[token]">) {
  await connection();
  const [t, tForms] = await Promise.all([
    getTranslations("privacyPolicy"),
    getTranslations("forms"),
  ]);
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-8 p-6">
      <HearPress />
      <Logo className="self-center" />
      <PressNotice text={tForms("noAnswer")} />
      <ClientMessages area="join">{children}</ClientMessages>
      <div className="flex flex-wrap justify-center gap-x-4 gap-y-2 pointer-coarse:gap-y-0">
        {/* A whole new document: this page's strict CSP must not stay for the app. */}
        <a href="/privacy" className={LINK}>
          {t("title")}
        </a>
        <PublishedLegalLinks className={LINK} />
      </div>
    </main>
  );
}
