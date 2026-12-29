import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { NeedsPlanBox } from "@/components/needs-plan-box";
import { PageTitle } from "@/components/page-title";
import { PageLoading } from "@/components/pixel/page-loading";
import { requireMember } from "@/server/auth/session";
import { getArtistPictureId } from "@/server/repositories/artist-picture";
import { getArtistProfile } from "@/server/repositories/artist-profile";
import { getListeningLook } from "@/server/repositories/listening-look";
import { getListeningWords } from "@/server/repositories/listening-words";
import { listPageVersions } from "@/server/repositories/page-versions";
import { isPersonalCopy } from "@/server/services/licence";
import { planNames } from "@/server/services/plan-names";
import { hasBenefit } from "@/server/services/plans";
import { VersionsEditor } from "./versions-editor";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("look.versions");
  return { title: t("title") };
}

export default async function PageVersionsPage() {
  const t = await getTranslations();
  return (
    <>
      <div className="flex flex-col gap-2">
        <Link
          href="/settings/look"
          className="tap-room self-start text-sm text-muted-foreground hover:text-foreground"
        >
          ← {t("look.versions.back")}
        </Link>
        <PageTitle tagline="pageVersions">{t("look.versions.title")}</PageTitle>
        <p className="max-w-prose text-muted-foreground">{t("look.versions.description")}</p>
      </div>
      <Suspense fallback={<PageLoading>{t("common.loading")}</PageLoading>}>
        <VersionsContent />
      </Suspense>
    </>
  );
}

async function VersionsContent() {
  const { user, membership } = await requireMember();
  const { workspaceId } = membership;
  const [versions, normalWords, look, profile, pictureId, included, names, t, copyNote] =
    await Promise.all([
      listPageVersions(workspaceId),
      getListeningWords(workspaceId),
      getListeningLook(workspaceId),
      getArtistProfile(workspaceId),
      getArtistPictureId(workspaceId),
      hasBenefit(workspaceId, "pageVersions"),
      planNames(),
      getTranslations("look.versions"),
      getTranslations("personalCopy"),
    ]);
  const plans = { pro: names.pro, max: names.max };
  return (
    <>
      {included ? null : isPersonalCopy() ? (
        <p className="pixel-box border bg-card p-5 text-sm">{copyNote("versionsTryItOut")}</p>
      ) : (
        <NeedsPlanBox
          id="versions-needs-plan"
          title={t("needsPlan.title", plans)}
          link={t("needsPlan.link")}
        >
          {t(versions.length > 0 ? "needsPlan.kept" : "needsPlan.tryIt", plans)}
        </NeedsPlanBox>
      )}
      <VersionsEditor
        versions={versions}
        normalWords={normalWords}
        look={look}
        included={included}
        artist={{ name: profile?.displayName ?? user.name, pictureId }}
        about={{
          artistName: profile?.displayName ?? null,
          artistBio: profile?.bio ?? null,
          artistLinks: profile?.links ?? {},
          profileName: profile?.displayName ?? null,
          artistPictureId: pictureId,
        }}
      />
    </>
  );
}
