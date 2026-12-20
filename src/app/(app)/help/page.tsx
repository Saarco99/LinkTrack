import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { GuideContent } from "@/components/guide/guide-content";
import { PageTitle } from "@/components/page-title";

// Waits for the whole guide, so links to one of its parts land there.
export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("guide");
  return { title: t("metaTitle") };
}

/** The same manual as the public /guide, inside the app. */
export default async function HelpPage() {
  const t = await getTranslations("guide");
  return (
    <>
      <PageTitle tagline="guide">{t("title")}</PageTitle>
      <p className="max-w-3xl text-muted-foreground">{t("intro")}</p>
      <GuideContent emailHelpHref="/help/email" />
    </>
  );
}
