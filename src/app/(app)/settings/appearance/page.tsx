import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { PageTitle } from "@/components/page-title";
import { requireMember } from "@/server/auth/session";
import { getAppearance } from "@/server/repositories/appearance";
import { AppearanceSettings } from "./appearance-settings";

/**
 * Rendered whole for each request, like the admin forms: without JavaScript a
 * streamed part never shows, and this form saves without it (the theme is
 * meant for people who may browse with scripts off).
 */
export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("appearance");
  return { title: t("title") };
}

export default async function AppearancePage() {
  const [t, { user }] = await Promise.all([getTranslations("appearance"), requireMember()]);
  return (
    <>
      <div className="flex flex-col gap-1">
        <PageTitle tagline="appearance">{t("title")}</PageTitle>
        <p className="max-w-prose text-muted-foreground">{t("description")}</p>
      </div>
      <AppearanceSettings saved={await getAppearance(user.id)} />
    </>
  );
}
