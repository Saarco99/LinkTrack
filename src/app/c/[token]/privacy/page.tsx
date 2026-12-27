import type { Metadata } from "next";
import { io } from "next/cache";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { LinkUnavailable, ListenShell } from "@/components/listen/listen-layout";
import { PageLoading } from "@/components/pixel/page-loading";
import { loadCatalogPrivacyNotice } from "@/server/services/catalog-page";

/** Waits for the token, like its layout: a layout's `instant` does not cover its pages. */
export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("listen.privacy");
  return { title: t("title"), robots: { index: false, follow: false }, referrer: "no-referrer" };
}

export default async function CatalogPrivacyNoticePage({
  params,
}: PageProps<"/c/[token]/privacy">) {
  const t = await getTranslations("common");
  return (
    <Suspense
      fallback={
        <ListenShell>
          <PageLoading>{t("loading")}</PageLoading>
        </ListenShell>
      }
    >
      <PrivacyNotice params={params} />
    </Suspense>
  );
}

/**
 * The instance owner's privacy text for this workspace (PROJECT_CONTEXT §7),
 * or a default one that describes what the listening page records.
 */
async function PrivacyNotice({ params }: Pick<PageProps<"/c/[token]/privacy">, "params">) {
  const { token } = await params;
  // Whether the link is still open depends on the clock.
  await io();
  const privacy = await loadCatalogPrivacyNotice(token);
  if (!privacy) return <LinkUnavailable optOutHref={`/c/${token}/opt-out`} />;
  const { notice, tellsAboutMarks } = privacy;
  const t = await getTranslations("listen.privacy");
  return (
    <ListenShell>
      <a
        href={`/c/${token}`}
        className="tap-room text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
      >
        ← {t("back")}
      </a>
      <article className="flex flex-col gap-4">
        <h1 className="font-pixel text-4xl">{t("title")}</h1>
        {notice ? (
          <p className="whitespace-pre-line">{notice}</p>
        ) : (
          <>
            <p>{t("defaultIntro")}</p>
            <p>{t("defaultRecorded")}</p>
            <p>{t("defaultNoThirdParties")}</p>
            <p>{t("catalogOptOut")}</p>
          </>
        )}
        {/* Also under the artist's own text, which may not know about marks. */}
        {tellsAboutMarks ? <p>{t("marks")}</p> : null}
        {/* The same goes for what is kept once their contact is deleted. */}
        <p>{t("catalogErasedCode")}</p>
      </article>
    </ListenShell>
  );
}
