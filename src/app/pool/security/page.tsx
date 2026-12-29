import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { PageTitle } from "@/components/page-title";
import { PageLoading } from "@/components/pixel/page-loading";
import { requireListener } from "@/server/auth/session";
import { hasPassword } from "@/server/services/first-password";
import { systemMailEnabled } from "@/server/services/system-mail";
import { CreatePasswordForm } from "../../(app)/settings/security/create-password-form";
import { TwoFactorSettings } from "../../(app)/settings/security/two-factor-settings";
import { createListenerPasswordAction } from "./actions";

export default async function PoolSecurityPage() {
  await requireListener();
  const t = await getTranslations();
  return (
    <>
      <PageTitle tagline="security">{t("security.title")}</PageTitle>
      <Suspense fallback={<PageLoading>{t("common.loading")}</PageLoading>}>
        <Security />
      </Suspense>
    </>
  );
}

async function Security() {
  const { user, profile } = await requireListener();
  if (!profile) redirect("/pool");
  if (!(await hasPassword(user.id))) {
    return <CreatePasswordForm email={user.email} action={createListenerPasswordAction} />;
  }
  return (
    <TwoFactorSettings
      enabled={user.twoFactorEnabled}
      resetEmail={systemMailEnabled() ? user.email : null}
    />
  );
}
