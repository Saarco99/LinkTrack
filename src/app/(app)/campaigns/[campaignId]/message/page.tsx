import { z } from "zod";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { PageLoading } from "@/components/pixel/page-loading";
import { requireMember } from "@/server/auth/session";
import { env } from "@/lib/env";
import { detectProvider } from "@/server/domain/email-providers";
import { editable } from "@/server/domain/message-compose";
import { getCampaign } from "@/server/repositories/campaigns";
import { listMessageTemplates } from "@/server/repositories/message-templates";
import { listSilentTracks } from "@/server/repositories/releases";
import { loadPreviewData } from "@/server/services/campaign-preview";
import { parseStepNotice } from "@/server/domain/campaign-steps";
import { saveTemplateAction } from "../../actions";
import { NothingToPlay } from "../../nothing-to-play";
import { StepNoticeBox } from "../../step-notice";
import { ComposeForm } from "./compose-form";
import { MessageIntro, MessageVisit } from "./message-visit";

async function MessageStep({ params, searchParams }: PageProps<"/campaigns/[campaignId]/message">) {
  const [{ campaignId }, query, { membership }, t] = await Promise.all([
    params,
    searchParams,
    requireMember(),
    getTranslations("campaigns.message"),
  ]);
  if (!z.uuid().safeParse(campaignId).success) notFound();
  const [campaign, preview, templates, silent] = await Promise.all([
    getCampaign(membership.workspaceId, campaignId),
    loadPreviewData(membership.workspaceId, campaignId),
    listMessageTemplates(membership.workspaceId),
    listSilentTracks(membership.workspaceId, campaignId),
  ]);
  if (!campaign || !preview) notFound();
  // The sample campaign's message was "sent" long ago: only its review shows.
  if (campaign.isSample) redirect(`/campaigns/${campaignId}/review`);
  const saved =
    campaign.subjectTemplate === null
      ? null
      : editable({
          subject: campaign.subjectTemplate,
          body: campaign.bodyTemplate,
          channels: campaign.channelTexts,
        });
  const appUrl = env().APP_URL;
  const notice = parseStepNotice(query);

  return (
    <MessageVisit saved={saved !== null}>
      <div className="flex flex-col gap-6">
        {notice ? <StepNoticeBox campaignId={campaignId} notice={notice} /> : null}
        <MessageIntro>
          <h2 className="font-pixel text-2xl">{t("title")}</h2>
          <p className="max-w-2xl text-sm text-muted-foreground">{t("intro")}</p>
        </MessageIntro>
        <NothingToPlay tracks={silent} isRelease={campaign.releaseId !== null} />
        <ComposeForm
          campaignId={campaignId}
          nothingToPlay={silent.length > 0}
          action={saveTemplateAction.bind(null, campaignId)}
          saved={saved}
          recipientsHref={`/campaigns/${campaignId}/recipients`}
          templates={templates}
          preview={preview}
          previewSettings={{
            appUrl,
            optOutLine: campaign.optOutLine,
            mailingAddress: campaign.mailingAddress,
          }}
          inboxCheckSettings={{
            sender: {
              fromEmail: campaign.accountFromEmail ?? "",
              provider: detectProvider(campaign.accountFromEmail ?? "") ?? "custom",
              dailyCap: campaign.accountPace?.dailyCap ?? 50,
              paceMinSeconds: campaign.accountPace?.minSeconds ?? 30,
              newlyConnected: campaign.accountNewlyConnected,
            },
            appUrl,
            listUnsubscribeHeader: campaign.accountListUnsubscribeHeader ?? false,
            optOutLine: campaign.optOutLine,
            campaignMessageCount: preview.recipients.length,
          }}
        />
      </div>
    </MessageVisit>
  );
}

export default async function MessagePage({
  params,
  searchParams,
}: PageProps<"/campaigns/[campaignId]/message">) {
  const t = await getTranslations("common");
  return (
    <Suspense fallback={<PageLoading>{t("loading")}</PageLoading>}>
      <MessageStep params={params} searchParams={searchParams} />
    </Suspense>
  );
}
