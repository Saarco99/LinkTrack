import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { findMember } from "@/server/auth/session";
import { campaignReportCsv } from "@/server/domain/campaign-report";
import { answerColumns } from "@/server/domain/own-questions";
import { reportTrackName } from "@/server/domain/release-report";
import { getCampaignReport } from "@/server/repositories/campaign-report";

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
  const report = await getCampaignReport(member.membership.workspaceId, parsed.data);
  if (!report) return answer(404);

  const [t, tStates, tChannels, tBounces] = await Promise.all([
    getTranslations("campaigns.review.report.csv"),
    getTranslations("campaigns.states"),
    getTranslations("sent.channels"),
    getTranslations("bounces.short"),
  ]);
  // A release adds columns for each track, so there is still one row per message.
  const releaseTracks = report.releaseTracks ?? [];
  // Each of the artist's own questions, under its words as they were asked.
  const questions = answerColumns(report.messages.flatMap((message) => message.answers));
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
    ...questions.map((question) => question.questionText),
  ];
  const favorites = new Map(releaseTracks.map((track) => [track.id, reportTrackName(track)]));
  const rows = report.messages.map((message) => [
    report.name,
    `${report.trackTitle}${report.trackVersion ? ` (${report.trackVersion})` : ""}`,
    message.recipientName,
    tStates(message.state),
    message.sentAt?.toISOString() ?? "",
    message.opened ? t("yes") : t("no"),
    String(message.plays),
    String(message.maxDepthPercent),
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
        String(heard?.maxDepthPercent ?? 0),
        heard?.completed ? t("yes") : t("no"),
        String(heard?.downloads ?? 0),
        heard?.willPlay ? t(`willPlayOptions.${heard.willPlay}`) : "",
      ];
    }),
    ...(report.releaseTracks ? [favorites.get(message.favoriteTrackId ?? "") ?? ""] : []),
    ...questions.map(
      ({ questionId, questionText }) =>
        message.answers.find(
          (answer) => answer.questionId === questionId && answer.questionText === questionText,
        )?.answer ?? "",
    ),
  ]);
  const csv = campaignReportCsv(headers, rows);
  return new Response(csv, {
    headers: {
      "Cache-Control": "no-store",
      "Content-Disposition": `attachment; filename="campaign-${report.id}-report.csv"`,
      "Content-Type": "text/csv; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
