import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { FeedbackWords } from "@/components/tracking/feedback-words";
import { AnswerCounts, OwnAnswers } from "@/components/tracking/own-answers";
import { ListeningHeatMap } from "@/components/tracking/listening-heat-map";
import { buttonVariants } from "@/components/ui/button";
import { summarizeCampaignReport } from "@/server/domain/campaign-report";
import { countAnswers } from "@/server/domain/page-questions";
import { summarizeReleaseTracks, type ReportTrack } from "@/server/domain/release-report";
import type { CampaignReportMessage } from "@/server/repositories/campaign-report";
import type { ListeningHeatMap as HeatMapData } from "@/server/services/heat-map";
import { ReleaseTracksReport } from "./release-tracks-report";
import { ScrollToLinked } from "./scroll-to-linked";

const STAGES = [
  "sent",
  "opened",
  "played",
  "completed",
  "downloaded",
  "feedback",
  "replied",
] as const;

export async function CampaignReportPanel({
  campaignId,
  messages,
  heatMap,
  trackTitle,
  releaseTracks,
  releaseHeatMaps,
}: {
  campaignId: string;
  messages: readonly CampaignReportMessage[];
  /** Null for a release: each of its tracks has its own. */
  heatMap: HeatMapData | null;
  trackTitle: string;
  /** Null when the campaign sends one track. */
  releaseTracks: readonly ReportTrack[] | null;
  releaseHeatMaps: ReadonlyMap<string, HeatMapData>;
}) {
  const counts = summarizeCampaignReport(messages);
  if (counts.sent === 0 && counts.bounced === 0) return null;
  const said = messages.filter(
    ({ comment, preferredVersion, ownAnswers }) =>
      comment || preferredVersion || ownAnswers.length > 0,
  );
  const answerCounts = countAnswers(
    messages.flatMap(({ state, ownAnswers }) => (state === "sent" ? [ownAnswers] : [])),
  );
  const [t, tReview, heatT] = await Promise.all([
    getTranslations("campaigns.review.report"),
    getTranslations("campaigns.review"),
    getTranslations("heatMap"),
  ]);

  return (
    <section
      aria-labelledby="campaign-report-heading"
      className="pixel-box flex flex-col gap-4 border p-4"
    >
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="campaign-report-heading" className="font-pixel text-xl">
            {t("title")}
          </h2>
          <p className="text-sm text-muted-foreground">{t("description")}</p>
        </div>
        <a
          href={`/api/campaigns/${campaignId}/report`}
          download
          className={buttonVariants({ variant: "outline" })}
        >
          {t("downloadCsv")}
        </a>
      </header>
      {counts.bounced > 0 ? (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-destructive">
          {t("bounced", { count: counts.bounced })}
          <Link
            href={`/sent?campaign=${campaignId}&result=bounced`}
            className="font-medium underline underline-offset-4"
          >
            {t("seeBounced")}
          </Link>
        </p>
      ) : null}
      {counts.sent === 0 ? null : (
        <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {STAGES.map((stage) => {
            const value = counts[stage];
            if (value === null) return null;
            const percent = Math.round((value / counts.sent) * 100);
            return (
              <li key={stage} className="pixel-box flex flex-col gap-2 border p-3">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-sm">{t(`stages.${stage}`)}</span>
                  <span className="font-pixel text-lg">
                    {value} <span className="text-xs text-muted-foreground">({percent}%)</span>
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-label={t(`stages.${stage}`)}
                  aria-valuemin={0}
                  aria-valuemax={counts.sent}
                  aria-valuenow={value}
                  className="h-2 overflow-hidden bg-muted"
                >
                  <div
                    className="animate-fill h-full bg-signal transition-[width]"
                    style={{ width: `${percent}%` }}
                  />
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {counts.wentToSoundCloud > 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("wentToSoundCloud", { count: counts.wentToSoundCloud })}
        </p>
      ) : null}
      {answerCounts.length > 0 ? (
        <section aria-labelledby="campaign-answers-heading" className="flex flex-col gap-2">
          <div>
            <h3 id="campaign-answers-heading" className="font-pixel text-lg">
              {t("answers.title")}
            </h3>
            <p className="text-sm text-muted-foreground">{t("answers.description")}</p>
          </div>
          <AnswerCounts counts={answerCounts} />
        </section>
      ) : null}
      {said.length > 0 ? (
        <section aria-labelledby="campaign-words-heading" className="flex flex-col gap-2">
          <div>
            <h3 id="campaign-words-heading" className="font-pixel text-lg">
              {t("words.title")}
            </h3>
            <p className="text-sm text-muted-foreground">{t("words.description")}</p>
          </div>
          <ScrollToLinked prefix="words-" />
          <ul className="flex flex-col divide-y divide-border">
            {said.map((message) => (
              // Sent links here. By recipient: a follow-up shows the same words.
              <li
                key={message.id}
                id={`words-${message.recipientId}`}
                tabIndex={-1}
                className="py-3 outline-none"
              >
                <p className="font-medium wrap-anywhere">
                  {/* A link stays open after its contact was deleted. */}
                  {message.recipientName || tReview("erased")}
                </p>
                <OwnAnswers answers={message.ownAnswers} />
                <FeedbackWords
                  comment={message.comment}
                  commentQuestion={message.commentQuestion}
                  preferredVersion={message.preferredVersion}
                />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {releaseTracks && counts.sent > 0 ? (
        <ReleaseTracksReport
          tracks={summarizeReleaseTracks(releaseTracks, messages)}
          heatMaps={releaseHeatMaps}
        />
      ) : null}
      {heatMap && counts.played > 0 ? (
        <section aria-labelledby="campaign-heat-map-heading" className="flex flex-col gap-2">
          <h3 id="campaign-heat-map-heading" className="font-pixel text-lg">
            {heatT("title")}
          </h3>
          <ListeningHeatMap
            map={heatMap.map}
            peaks={heatMap.peaks}
            trackTitle={trackTitle}
            description={heatT("campaignDescription")}
          />
        </section>
      ) : null}
    </section>
  );
}
