import Link from "next/link";
import { io } from "next/cache";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { z } from "zod";
import { LookPart } from "@/components/listen/look-part";
import { PageLoading } from "@/components/pixel/page-loading";
import { TrackReportView } from "@/components/report/track-report-view";
import { requireMember } from "@/server/auth/session";
import { shownLogoOf } from "@/server/domain/listening-look";
import { shownLook } from "@/server/services/listening-look";
import { buildTrackReport } from "@/server/services/track-report";

export default async function TrackReportPreviewPage({
  params,
}: PageProps<"/tracks/[trackId]/report">) {
  const t = await getTranslations("common");
  return (
    <Suspense fallback={<PageLoading>{t("loading")}</PageLoading>}>
      <Preview params={params} />
    </Suspense>
  );
}

/** Exactly what a report link shows, so the artist can check it before sharing. */
async function Preview({ params }: Pick<PageProps<"/tracks/[trackId]/report">, "params">) {
  const [{ trackId }, { membership }, t] = await Promise.all([
    params,
    requireMember(),
    getTranslations("tracks.reportPreview"),
  ]);
  if (!z.uuid().safeParse(trackId).success) notFound();
  await io();
  const [report, look] = await Promise.all([
    buildTrackReport(membership.workspaceId, trackId),
    shownLook(membership.workspaceId),
  ]);
  if (!report) notFound();
  return (
    <>
      <div className="flex flex-col gap-2 print:hidden">
        <Link
          href={`/tracks/${trackId}`}
          className="tap-room text-sm text-muted-foreground hover:text-foreground"
        >
          ← {t("back")}
        </Link>
        {/* The report's track title is the page's one h1. */}
        <p className="font-pixel text-xl text-success">{t("title")}</p>
        <p className="text-sm text-muted-foreground">{t("description")}</p>
      </div>
      {/* As recipients see it: in the artist's look, or Studio, whatever the app's theme. */}
      <LookPart look={look} className="max-w-2xl p-6">
        <TrackReportView report={report} asOf={new Date()} logo={shownLogoOf(look)} />
      </LookPart>
    </>
  );
}
