import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { NeedsPlanBox } from "@/components/needs-plan-box";
import { PageTitle } from "@/components/page-title";
import { PageLoading } from "@/components/pixel/page-loading";
import { buttonVariants } from "@/components/ui/button";
import { requireMember } from "@/server/auth/session";
import { shownLogoOf } from "@/server/domain/listening-look";
import { lowestPlanWith } from "@/server/domain/plans";
import { getArtistPictureId } from "@/server/repositories/artist-picture";
import { getArtistProfile } from "@/server/repositories/artist-profile";
import {
  countCatalogAudience,
  getCatalog,
  listCatalogCandidates,
} from "@/server/repositories/catalog";
import { getCatalogSummary, type CatalogSummary } from "@/server/repositories/catalog-results";
import { listContactTags } from "@/server/repositories/contacts";
import { shownLook } from "@/server/services/listening-look";
import { isPersonalCopy } from "@/server/services/licence";
import { shownWords } from "@/server/services/shown-words";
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
        <Link
          href="/tracks"
          className="tap-room text-sm text-muted-foreground hover:text-foreground"
        >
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
  const { membership } = await requireMember();
  const { workspaceId } = membership;
  const [stored, library, lists, included, names, profile, pictureId, look, pageWords, summary] =
    await Promise.all([
      getCatalog(workspaceId),
      listCatalogCandidates(workspaceId),
      listContactTags(workspaceId),
      hasBenefit(workspaceId, "catalog"),
      planNames(),
      getArtistProfile(workspaceId),
      getArtistPictureId(workspaceId),
      shownLook(workspaceId),
      shownWords(workspaceId),
      getCatalogSummary(workspaceId),
    ]);
  const [audienceCount, t, copyNote] = await Promise.all([
    countCatalogAudience(workspaceId, stored),
    getTranslations("catalog.editor"),
    getTranslations("personalCopy"),
  ]);
  const planName = names[lowestPlanWith("catalog")];
  return (
    <>
      {included ? null : isPersonalCopy() ? (
        <p className="pixel-box border bg-card p-5 text-sm">{copyNote("catalogTryItOut")}</p>
      ) : (
        <NeedsPlanBox
          id="catalog-needs-plan"
          title={t("needsPlan", { plan: planName })}
          link={t("plan.link")}
        >
          {t(stored.tracks.length > 0 ? "keptWithoutPlan" : "tryItOut", { plan: planName })}
        </NeedsPlanBox>
      )}
      {/* Without the plan there is nothing to count, but what came in before stays. */}
      {included || summary.opened > 0 ? <Summary {...summary} /> : null}
      <CatalogEditor
        action={saveCatalogAction}
        initial={stored}
        library={library}
        lists={lists}
        audienceCount={audienceCount}
        planName={planName}
        personalCopy={isPersonalCopy()}
        // The page's own name, not the account's: without a profile the page has none.
        artist={{ name: profile?.displayName ?? null, pictureId }}
        look={look}
        logo={shownLogoOf(look)}
        pageWords={pageWords}
      />
    </>
  );
}

/** The numbers so far, and the way to who did what. */
async function Summary({ opened, listened, downloads }: CatalogSummary) {
  const t = await getTranslations("catalog.results.summary");
  return (
    <section
      aria-labelledby="catalog-summary-heading"
      className="flex max-w-3xl flex-wrap items-center justify-between gap-3 pixel-box border bg-card p-4"
    >
      <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
        <h2 id="catalog-summary-heading" className="font-pixel text-lg">
          {t("title")}
        </h2>
        <p className="text-sm text-muted-foreground">
          {opened === 0
            ? t("nobody")
            : [
                t("opened", { count: opened }),
                t("listened", { count: listened }),
                t("downloads", { count: downloads }),
              ].join(" · ")}
        </p>
      </div>
      {opened > 0 ? (
        <Link
          href="/tracks/catalog/results"
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          {t("link")}
        </Link>
      ) : null}
    </section>
  );
}
