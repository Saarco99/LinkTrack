import type { Metadata } from "next";
import { io } from "next/cache";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { ListenShell } from "@/components/listen/listen-layout";
import { TrackReportView } from "@/components/report/track-report-view";
import { shownLogoOf } from "@/server/domain/listening-look";
import { lookOfReportToken } from "@/server/services/listening-look";
import { openTrackReport } from "@/server/services/track-report";

/** Waits for the token, like its layout: a layout's `instant` does not cover its pages. */
export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("report");
  // The same title for every link, open or not, so it reveals nothing.
  return {
    title: t("metaTitle"),
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

export default async function SharedReportRoute({ params }: PageProps<"/r/[token]">) {
  const t = await getTranslations("common");
  return (
    <Suspense
      fallback={
        <ListenShell>
          <p className="text-muted-foreground">{t("loading")}</p>
        </ListenShell>
      }
    >
      <SharedReport params={params} />
    </Suspense>
  );
}

async function SharedReport({ params }: Pick<PageProps<"/r/[token]">, "params">) {
  const { token } = await params;
  // Expiry depends on the clock.
  await io();
  const now = new Date();
  const [report, look] = await Promise.all([openTrackReport(token, now), lookOfReportToken(token)]);
  if (!report) return <ReportUnavailable />;
  return (
    <ListenShell>
      <TrackReportView report={report} asOf={now} logo={shownLogoOf(look)} />
    </ListenShell>
  );
}

/** The one answer for malformed, unknown, expired and revoked links (CLAUDE.md §10). */
async function ReportUnavailable() {
  const t = await getTranslations("report.unavailable");
  return (
    <ListenShell>
      <div className="flex flex-col gap-3">
        <h1 className="font-pixel text-4xl">{t("title")}</h1>
        <p className="text-muted-foreground">{t("description")}</p>
      </div>
    </ListenShell>
  );
}
