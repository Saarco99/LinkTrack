import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { GuideContent } from "@/components/guide/guide-content";
import { PageTitle } from "@/components/page-title";
import { PublicShell } from "@/components/public/public-shell";
import { publicMetadata } from "@/lib/public-metadata";

// Waits for the whole guide, so links to one of its parts land there.
export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("guide");
  return publicMetadata({
    path: "/guide",
    title: t("metaTitle"),
    description: t("metaDescription"),
  });
}

/** The user manual, public so artists can read it before they sign up. */
export default async function GuidePage() {
  const t = await getTranslations("guide");
  return (
    <PublicShell current="guide">
      <div className="flex flex-col gap-4">
        <PageTitle tagline="guide">{t("title")}</PageTitle>
        <p className="max-w-3xl text-muted-foreground">{t("intro")}</p>
      </div>
      <GuideContent emailHelpHref="/guide/email" />
    </PublicShell>
  );
}
