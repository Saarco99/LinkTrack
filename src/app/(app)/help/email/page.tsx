import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { EmailSetupHelp } from "@/components/guide/email-setup-help";
import { PageTitle } from "@/components/page-title";
import { buttonVariants } from "@/components/ui/button";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("help.emailSetup");
  return { title: t("title") };
}

/** The same page as the public /guide/email, inside the app. */
export default async function HelpEmailPage() {
  const t = await getTranslations("help.emailSetup");
  return (
    <>
      <div className="flex flex-col gap-4">
        <Link
          href="/help"
          className="tap-room self-start text-sm text-muted-foreground hover:text-foreground"
        >
          ← {t("backToGuide")}
        </Link>
        <PageTitle tagline="emailSetup">{t("title")}</PageTitle>
        <p className="max-w-3xl text-muted-foreground">{t("intro")}</p>
        <Link href="/settings/email" className={buttonVariants({ className: "self-start" })}>
          {t("openSettings")}
        </Link>
      </div>
      <EmailSetupHelp />
    </>
  );
}
