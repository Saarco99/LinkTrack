import { getFormatter, getTranslations } from "next-intl/server";
import { ArtistAvatar } from "@/components/artist-avatar";
import { ArtistLogo } from "@/components/listen/artist-logo";
import { questionToShow } from "@/server/domain/listening/feedback";
import type { ShownLogo } from "@/server/domain/listening-look";
import type { TrackReport } from "@/server/services/track-report";
import { PrintButton } from "./print-button";

/** A date-only value ("2026-12-05"), shown as the same calendar day everywhere. */
function calendarDay(value: string): Date {
  return new Date(`${value}T00:00:00Z`);
}

/**
 * The read-only report a label or the press sees, also shown to the artist as
 * a preview. Everything in `report` is already filtered for consent; this
 * component only lays it out. Light on paper: see `.report-print` in globals.css.
 */
export async function TrackReportView({
  report,
  asOf,
  logo,
}: {
  report: TrackReport;
  asOf: Date;
  logo: ShownLogo | null;
}) {
  const [t, tKinds, tForm, format] = await Promise.all([
    getTranslations("report"),
    getTranslations("tracks.support.kinds"),
    getTranslations("listen.feedback"),
    getFormatter(),
  ]);
  const { header, summary, supportLog, supporters } = report;
  const quoted = supporters.map((supporter) => ({
    ...supporter,
    question: questionToShow(supporter.question, tForm("comment")),
  }));
  const day = (date: Date) => format.dateTime(date, { dateStyle: "medium", timeZone: "UTC" });
  const stats = [
    { key: "sent", value: t("people", { count: summary.sent }) },
    { key: "played", value: t("people", { count: summary.played }) },
    { key: "completed", value: t("people", { count: summary.completed }) },
    { key: "willPlay", value: t("people", { count: summary.willPlay }) },
  ] as const;

  return (
    <article className="report-print flex flex-col gap-8">
      <header className="flex flex-col gap-3">
        {logo ? <ArtistLogo logo={logo} artistName={header.profileName} /> : null}
        <p className="text-sm text-muted-foreground">{t("kicker")}</p>
        <div className="flex items-center gap-3">
          {header.profileName && !logo ? (
            <ArtistAvatar name={header.profileName} pictureId={header.artistPictureId} size="md" />
          ) : null}
          <div className="flex min-w-0 flex-col">
            {header.artistName ? (
              <p className="text-sm text-muted-foreground">{header.artistName}</p>
            ) : null}
            <h1 className="font-pixel text-3xl text-balance sm:text-4xl">
              {header.title}
              {header.version ? (
                <span className="text-muted-foreground"> · {header.version}</span>
              ) : null}
            </h1>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">{t("asOf", { date: day(asOf) })}</p>
          <PrintButton label={t("print")} />
        </div>
      </header>

      <section aria-labelledby="report-numbers" className="flex flex-col gap-3">
        <h2 id="report-numbers" className="sr-only">
          {t("kicker")}
        </h2>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {stats.map((stat) => (
            <div key={stat.key} className="pixel-box flex flex-col gap-1 border p-3">
              <dt className="text-sm text-muted-foreground">{t(`stats.${stat.key}`)}</dt>
              <dd className="font-pixel text-xl">{stat.value}</dd>
            </div>
          ))}
          <div className="pixel-box flex flex-col gap-1 border p-3">
            <dt className="text-sm text-muted-foreground">{t("stats.rating")}</dt>
            <dd className="flex flex-col">
              {summary.averageRating === null ? (
                <span className="text-sm">{t("noRatings")}</span>
              ) : (
                <>
                  <span className="font-pixel text-xl">
                    {t("ratingValue", { rating: format.number(summary.averageRating) })}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {t("ratingFrom", { count: summary.rated })}
                  </span>
                </>
              )}
            </dd>
          </div>
        </dl>
        <p className="text-xs text-muted-foreground">{t("countsNote")}</p>
      </section>

      <section aria-labelledby="report-support" className="flex flex-col gap-3">
        <h2 id="report-support" className="font-pixel text-xl">
          {t("supportHeading")}
        </h2>
        {supportLog.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("supportEmpty")}</p>
        ) : (
          <ul className="pixel-box flex flex-col divide-y divide-border border">
            {supportLog.map((entry, index) => (
              <li key={index} className="flex flex-col gap-1 px-4 py-3 break-inside-avoid">
                <p className="text-sm text-muted-foreground">
                  {tKinds(entry.kind)} · {day(calendarDay(entry.playedOn))}
                </p>
                {entry.outlet ? <p className="font-medium">{entry.outlet}</p> : null}
                {entry.creditedName ? (
                  <p className="text-sm">{t("playedBy", { name: entry.creditedName })}</p>
                ) : null}
                {entry.url ? (
                  <a
                    href={entry.url}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    className="text-sm break-all underline underline-offset-4"
                    dir="ltr"
                  >
                    <span className="print:hidden">{t("openLink")}</span>
                    <span className="hidden print:inline">{entry.url}</span>
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="report-supporters" className="flex flex-col gap-3">
        <h2 id="report-supporters" className="font-pixel text-xl">
          {t("supportersHeading")}
        </h2>
        {supporters.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("supportersEmpty")}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {quoted.map(({ question, ...supporter }, index) => (
              <li
                key={index}
                className="pixel-box flex flex-col gap-2 border p-4 break-inside-avoid"
              >
                {question ? <p className="text-sm font-medium wrap-anywhere">{question}</p> : null}
                {supporter.quote ? (
                  <blockquote className="whitespace-pre-line text-balance">
                    “{supporter.quote}”
                  </blockquote>
                ) : null}
                <p className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-muted-foreground">
                  <span className="font-medium text-foreground">{supporter.name}</span>
                  {supporter.rating !== null ? (
                    <span>{t("rated", { rating: supporter.rating })}</span>
                  ) : null}
                  {supporter.willPlay !== null ? (
                    <span>{t(`willPlay.${supporter.willPlay}`)}</span>
                  ) : null}
                </p>
              </li>
            ))}
          </ul>
        )}
        {report.privateFeedback > 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("privateFeedback", {
              count: report.privateFeedback,
              quoted: String(supporters.length > 0),
            })}
          </p>
        ) : null}
      </section>

      <p className="border-t border-border pt-4 text-xs text-muted-foreground">
        {t("consentNote")}
      </p>
    </article>
  );
}
