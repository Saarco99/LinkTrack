import { PageTitle } from "@/components/page-title";
import { PageLoading } from "@/components/pixel/page-loading";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { requireMember } from "@/server/auth/session";
import { hasPassword } from "@/server/services/first-password";
import { systemMailEnabled } from "@/server/services/system-mail";
import { createPasswordAction } from "./actions";
import { CreatePasswordForm } from "./create-password-form";
import { TwoFactorSettings } from "./two-factor-settings";

export default async function SecurityPage() {
  const t = await getTranslations();
  return (
    <>
      <PageTitle tagline="security">{t("security.title")}</PageTitle>
      <Suspense fallback={<PageLoading>{t("common.loading")}</PageLoading>}>
        <SecurityContent />
      </Suspense>
    </>
  );
}

async function SecurityContent() {
  const { user } = await requireMember();
  if (!(await hasPassword(user.id)))
    return <CreatePasswordForm email={user.email} action={createPasswordAction} />;
  return (
    <TwoFactorSettings
      enabled={user.twoFactorEnabled}
      resetEmail={systemMailEnabled() ? user.email : null}
    />
  );
}
