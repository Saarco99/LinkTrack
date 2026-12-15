import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { requireMember } from "@/server/auth/session";

export default async function DashboardPage() {
  const t = await getTranslations();
  return (
    <>
      <h1 className="text-2xl font-semibold">{t("dashboard.title")}</h1>
      <Suspense fallback={<p className="text-muted-foreground">{t("common.loading")}</p>}>
        <DashboardContent />
      </Suspense>
    </>
  );
}

async function DashboardContent() {
  const [{ user, membership }, t] = await Promise.all([
    requireMember(),
    getTranslations("dashboard"),
  ]);
  return (
    <section className="flex flex-col gap-4">
      <p>{t("signedInAs", { name: user.name })}</p>
      <p className="text-muted-foreground">
        {t("workspace", { name: membership.workspaceName, role: t(`roles.${membership.role}`) })}
      </p>
      <Alert>
        <AlertDescription>
          {user.twoFactorEnabled ? t("twoFactorOn") : t("twoFactorOff")}
        </AlertDescription>
      </Alert>
      <p className="text-sm text-muted-foreground">{t("comingSoon")}</p>
    </section>
  );
}
