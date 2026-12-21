import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { PageTitle } from "@/components/page-title";
import { PageLoading } from "@/components/pixel/page-loading";
import { requireMember } from "@/server/auth/session";
import { lowestPlanWith } from "@/server/domain/plans";
import { getArtistPictureId } from "@/server/repositories/artist-picture";
import { getArtistProfile } from "@/server/repositories/artist-profile";
import { getListeningExtras } from "@/server/repositories/listening-extras";
import { getListeningLook } from "@/server/repositories/listening-look";
import { planNames } from "@/server/services/plan-names";
import { hasBenefit } from "@/server/services/plans";
import { LookEditor } from "./look-editor";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("look");
  return { title: t("title") };
}

export default async function LookPage() {
  const t = await getTranslations();
  return (
    <>
      <div className="flex flex-col gap-1">
        <PageTitle tagline="look">{t("look.title")}</PageTitle>
        <p className="max-w-prose text-muted-foreground">{t("look.description")}</p>
      </div>
      <Suspense fallback={<PageLoading>{t("common.loading")}</PageLoading>}>
        <LookContent />
      </Suspense>
    </>
  );
}

async function LookContent() {
  const { user, membership } = await requireMember();
  const { workspaceId } = membership;
  const [profile, pictureId, saved, savedExtras, included, names] = await Promise.all([
    getArtistProfile(workspaceId),
    getArtistPictureId(workspaceId),
    getListeningLook(workspaceId),
    getListeningExtras(workspaceId),
    hasBenefit(workspaceId, "ownLook"),
    planNames(),
  ]);
  return (
    <LookEditor
      saved={saved}
      savedExtras={savedExtras}
      included={included}
      planName={names[lowestPlanWith("ownLook")]}
      artist={{ name: profile?.displayName ?? user.name, pictureId }}
    />
  );
}
