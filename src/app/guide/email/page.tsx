import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { EmailSetupHelp } from "@/components/guide/email-setup-help";
import { PageTitle } from "@/components/page-title";
import { PublicShell } from "@/components/public/public-shell";
import { publicMetadata } from "@/lib/public-metadata";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("help.emailSetup");
  return publicMetadata({ path: "/guide/email", title: t("title"), description: t("intro") });
}

/** Public like the guide, so artists can read it before they sign up. */
export default async function GuideEmailPage() {
  const t = await getTranslations("help.emailSetup");
  return (
    <PublicShell current="guide">
      <div className="flex flex-col gap-4">
        <Link
          href="/guide"
          className="tap-room self-start text-sm text-muted-foreground hover:text-foreground"
        >
          ← {t("backToGuide")}
        </Link>
        <PageTitle tagline="emailSetup">{t("title")}</PageTitle>
        <p className="max-w-3xl text-muted-foreground">{t("intro")}</p>
      </div>
      <EmailSetupHelp />
    </PublicShell>
  );
}
