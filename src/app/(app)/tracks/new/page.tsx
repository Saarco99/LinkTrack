import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { requireMember } from "@/server/auth/session";
import { NewTrackForm } from "./new-track-form";

export default async function NewTrackPage() {
  const t = await getTranslations();
  return (
    <>
      <h1 className="text-2xl font-semibold">{t("tracks.form.createTitle")}</h1>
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
