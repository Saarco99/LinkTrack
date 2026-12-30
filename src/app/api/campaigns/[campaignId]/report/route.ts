import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { findMember } from "@/server/auth/session";
import { writeCsv } from "@/server/domain/csv";
import { questionToShow, type WillPlay } from "@/server/domain/listening/feedback";
import { heardCell } from "@/server/domain/listening/heard";
import { reportTrackName } from "@/server/domain/release-report";
import { localMinute } from "@/server/domain/release-day";
import { getCampaignReport } from "@/server/repositories/campaign-report";
import { getWorkspaceTimeZone } from "@/server/repositories/workspace-time-zone";

function answer(status: number): Response {
  return new Response(null, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function GET(
  _request: Request,
  context: RouteContext<"/api/campaigns/[campaignId]/report">,
) {
  const member = await findMember();
  if (!member) return answer(401);
  const parsed = z.uuid().safeParse((await context.params).campaignId);
  if (!parsed.success) return answer(404);
  const { workspaceId } = member.membership;
  const [report, timeZone] = await Promise.all([
    getCampaignReport(workspaceId, parsed.data),
    getWorkspaceTimeZone(workspaceId),
  ]);
  if (!report) return answer(404);

  const [t, tStates, tChannels, tBounces, tForm, tAnswers] = await Promise.all([
    getTranslations("campaigns.review.report.csv"),
    getTranslations("campaigns.states"),
    getTranslations("sent.channels"),
    getTranslations("bounces.short"),
    getTranslations("listen.feedback"),
    getTranslations("ownAnswers.answers"),
  ]);
  // A release adds columns for each track, so there is still one row per message.
  const releaseTracks = report.releaseTracks ?? [];
  const headers = [
    t("campaign"),
    t("track"),
    t("recipient"),
    t("state"),
    t("sentAt"),
    t("opened"),
    t("plays"),
    t("listenDepth"),
    t("completed"),
    t("feedback"),
    t("rating"),
    t("willPlay"),
    t("replied"),
    t("channel"),
    t("wentToSoundCloud"),
    t("bounced"),
    t("downloads"),
    ...releaseTracks.flatMap((track) => {
      const name = { track: reportTrackName(track) };
      return [
        t("trackPlays", name),
        t("trackHeard", name),
        t("trackCompleted", name),
        t("trackDownloads", name),
        t("trackWillPlay", name),
      ];
    }),
    ...(report.releaseTracks ? [t("favorite")] : []),
    // Last, so the columns before them stay where people's sheets expect them.
    t("preferredVersion"),
    t("commentQuestion"),
    t("comment"),
    // One column for all: the questions differ by person and change over time,
    // so a column for each would leave a sheet that is mostly empty.
    t("ownAnswers"),
  ];
  const favorites = new Map(releaseTracks.map((track) => [track.id, reportTrackName(track)]));
  const rows = report.messages.map((message) => [
    report.name,
    `${report.trackTitle}${report.trackVersion ? ` (${report.trackVersion})` : ""}`,
    message.recipientName,
    tStates(message.state),
    message.sentAt ? localMinute(message.sentAt, timeZone) : "",
    message.opened ? t("yes") : t("no"),
    String(message.plays),
    heardCell(message.plays, message.maxDepthPercent),
    message.completed ? t("yes") : t("no"),
    message.gaveFeedback ? t("yes") : t("no"),
    message.feedbackRating === null ? "" : String(message.feedbackRating),
    message.feedbackWillPlay ? t(`willPlayOptions.${message.feedbackWillPlay}`) : "",
    message.replied ? t("yes") : t("no"),
    tChannels(message.channel),
    message.wentToSoundCloud ? t("yes") : t("no"),
    message.bounceReason ? tBounces(message.bounceReason) : "",
    String(message.downloads),
    ...releaseTracks.flatMap((track) => {
      const heard = message.tracks.get(track.id);
      return [
        String(heard?.plays ?? 0),
        heardCell(heard?.plays ?? 0, heard?.maxDepthPercent ?? 0),
        heard?.completed ? t("yes") : t("no"),
        String(heard?.downloads ?? 0),
        heard?.willPlay ? t(`willPlayOptions.${heard.willPlay}`) : "",
      ];
    }),
    ...(report.releaseTracks ? [favorites.get(message.favoriteTrackId ?? "") ?? ""] : []),
    message.preferredVersion ?? "",
    questionToShow(message.commentQuestion, tForm("comment")) ?? "",
    message.comment ?? "",
    message.ownAnswers
      .map(({ kind, question, answer }) => {
        const said = kind === "yes_maybe_no" ? tAnswers(answer as WillPlay) : answer;
        return `${question} ${said}`.replace(/[\s|]+/g, " ");
      })
      // On one line, so a row of the sheet stays one row high and easy to filter.
      .join(" | "),
  ]);
  const csv = writeCsv(headers, rows);
  return new Response(csv, {
    headers: {
      "Cache-Control": "no-store",
      "Content-Disposition": `attachment; filename="campaign-${report.id}-report.csv"`,
      "Content-Type": "text/csv; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
