import { PageTitle } from "@/components/page-title";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { requireMember } from "@/server/auth/session";
import { NewTrackForm } from "./new-track-form";

export default async function NewTrackPage() {
  const t = await getTranslations();
  return (
    <>
      <PageTitle tagline="trackNew">{t("tracks.form.createTitle")}</PageTitle>
      <Suspense fallback={<p className="text-muted-foreground">{t("common.loading")}</p>}>
        <MemberOnly />
      </Suspense>
    </>
  );
}

async function MemberOnly() {
  await requireMember();
  return <NewTrackForm />;
}
