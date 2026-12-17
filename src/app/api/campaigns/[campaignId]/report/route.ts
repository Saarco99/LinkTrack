import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { findMember } from "@/server/auth/session";
import { campaignReportCsv } from "@/server/domain/campaign-report";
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
  ];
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
