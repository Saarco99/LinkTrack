import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { PageTitle } from "@/components/page-title";
import { PageLoading } from "@/components/pixel/page-loading";
import { requireMember } from "@/server/auth/session";
import { shownLogoOf } from "@/server/domain/listening-look";
import { lowestPlanWith } from "@/server/domain/plans";
import { getArtistProfile } from "@/server/repositories/artist-profile";
import {
  countCatalogAudience,
  getCatalog,
  listCatalogCandidates,
} from "@/server/repositories/catalog";
import { listContactTags } from "@/server/repositories/contacts";
import { shownLook } from "@/server/services/listening-look";
import { isPersonalCopy } from "@/server/services/licence";
import { planNames } from "@/server/services/plan-names";
import { hasBenefit } from "@/server/services/plans";
import { saveCatalogAction } from "./actions";
import { CatalogEditor } from "./catalog-editor";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("catalog.editor");
  return { title: t("title") };
}

export default async function CatalogPage() {
  const t = await getTranslations();
  return (
    <>
      <div className="flex flex-col gap-2">
        <Link href="/tracks" className="text-sm text-muted-foreground hover:text-foreground">
          ← {t("tracks.backToList")}
        </Link>
        <PageTitle tagline="catalog">{t("catalog.editor.title")}</PageTitle>
        <p className="max-w-prose text-muted-foreground">{t("catalog.editor.description")}</p>
      </div>
      <Suspense fallback={<PageLoading>{t("common.loading")}</PageLoading>}>
        <CatalogContent />
      </Suspense>
    </>
  );
}

async function CatalogContent() {
  const { user, membership } = await requireMember();
  const { workspaceId } = membership;
  const [stored, library, lists, included, names, profile, look] = await Promise.all([
    getCatalog(workspaceId),
    listCatalogCandidates(workspaceId),
    listContactTags(workspaceId),
    hasBenefit(workspaceId, "catalog"),
    planNames(),
    getArtistProfile(workspaceId),
    shownLook(workspaceId),
  ]);
  const audienceCount = await countCatalogAudience(workspaceId, stored);
  return (
    <CatalogEditor
      action={saveCatalogAction}
      initial={stored}
      library={library}
      lists={lists}
      audienceCount={audienceCount}
      included={included}
      planName={names[lowestPlanWith("catalog")]}
      personalCopy={isPersonalCopy()}
      artistName={profile?.displayName ?? user.name}
      look={look}
      logo={shownLogoOf(look)}
    />
  );
}
