import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { PageTitle } from "@/components/page-title";
import { PageLoading } from "@/components/pixel/page-loading";
import { requireListener } from "@/server/auth/session";
import { ListenerForm } from "./listener-form";

export default async function PoolPage() {
  const t = await getTranslations("common");
  return (
    <Suspense fallback={<PageLoading>{t("loading")}</PageLoading>}>
      <Pool />
    </Suspense>
  );
}

async function Pool() {
  const [{ user, profile, open }, t] = await Promise.all([
    requireListener(),
    getTranslations("pool"),
  ]);
  // The first visit, by whichever way the account was made.
  if (!profile) {
    return (
      <>
        <PageTitle tagline="poolWelcome">{t("welcome.title")}</PageTitle>
        <p className="max-w-xl text-sm text-muted-foreground">{t("welcome.text")}</p>
        <ListenerForm
          initial={{ publicName: user.name, role: "", genres: [] }}
          submit={t("welcome.submit")}
        />
      </>
    );
  }
  return (
    <>
      <PageTitle tagline="pool">{t("title")}</PageTitle>
      <p className="max-w-xl text-muted-foreground">{t(open ? "empty" : "closed")}</p>
    </>
  );
}
