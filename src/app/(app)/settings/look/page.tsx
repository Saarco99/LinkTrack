import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { PageTitle } from "@/components/page-title";
import { PageLoading } from "@/components/pixel/page-loading";
import { requireMember } from "@/server/auth/session";
import { getArtistPictureId } from "@/server/repositories/artist-picture";
import { getArtistProfile } from "@/server/repositories/artist-profile";
import { getListeningLook } from "@/server/repositories/listening-look";
import { getListeningWords } from "@/server/repositories/listening-words";
import { getPoolLine } from "@/server/repositories/pool-line";
import { isPersonalCopy } from "@/server/services/licence";
import { poolIsOpenToEverybody } from "@/server/services/listeners";
import { planNames } from "@/server/services/plan-names";
import { hasBenefit } from "@/server/services/plans";
import { LookEditor } from "./look-editor";
import { PoolLineSetting } from "./pool-line-setting";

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
  const [profile, pictureId, saved, savedWords, included, names, poolLine] = await Promise.all([
    getArtistProfile(workspaceId),
    getArtistPictureId(workspaceId),
    getListeningLook(workspaceId),
    getListeningWords(workspaceId),
    hasBenefit(workspaceId, "ownLook"),
    planNames(),
    poolIsOpenToEverybody() ? getPoolLine(workspaceId) : null,
  ]);
  return (
    <>
      <LookEditor
        saved={saved}
        savedWords={savedWords}
        included={included}
        plans={names}
        personalCopy={isPersonalCopy()}
        artist={{ name: profile?.displayName ?? user.name, pictureId }}
      />
      {poolLine === null ? null : <PoolLineSetting on={poolLine} />}
    </>
  );
}
