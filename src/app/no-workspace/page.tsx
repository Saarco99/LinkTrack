import { HearPress } from "@/components/notifications/hear-press";
import { PressNotice } from "@/components/press-notice";
import { PageTitle } from "@/components/page-title";
import { getTranslations } from "next-intl/server";
import { SignOutButton } from "@/components/auth/sign-out-button";

export default async function NoWorkspacePage() {
  const t = await getTranslations("noWorkspace");
  const tForms = await getTranslations("forms");
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-4 p-6">
      <HearPress />
      <PressNotice text={tForms("noAnswer")} />
      <PageTitle tagline="noWorkspace">{t("title")}</PageTitle>
      <p className="text-muted-foreground">{t("description")}</p>
      <SignOutButton>{t("signOut")}</SignOutButton>
    </main>
  );
}
