import { PageTitle } from "@/components/page-title";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { requireMember } from "@/server/auth/session";
import { TwoFactorSettings } from "./two-factor-settings";

export default async function SecurityPage() {
  const t = await getTranslations();
  return (
    <>
      <PageTitle tagline="security">{t("security.title")}</PageTitle>
      <Suspense fallback={<p className="text-muted-foreground">{t("common.loading")}</p>}>
        <SecurityContent />
      </Suspense>
    </>
  );
}

async function SecurityContent() {
  const { user } = await requireMember();
  return <TwoFactorSettings enabled={user.twoFactorEnabled} />;
}
