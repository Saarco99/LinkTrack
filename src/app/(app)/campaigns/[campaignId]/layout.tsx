import { PageTitle } from "@/components/page-title";
import { PageLoading } from "@/components/pixel/page-loading";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { z } from "zod";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { requireMember } from "@/server/auth/session";
import { getCampaign, getCampaignProgress } from "@/server/repositories/campaigns";
import { stepsDone } from "@/server/domain/campaign-steps";
import { campaignDownloadIsUnmarkable } from "@/server/services/marked-downloads";
import { CopyCampaign } from "../copy-campaign";
import { copyCampaignAction } from "../actions";
import { trackLabel } from "../labels";
import { StepGuardProvider } from "../step-guard";
import { StepNav } from "../step-nav";
import { SampleBadge } from "../../sample-data/sample-badge";

export default async function CampaignLayout({
  params,
  children,
}: LayoutProps<"/campaigns/[campaignId]">) {
  const t = await getTranslations();
  const loading = <PageLoading>{t("common.loading")}</PageLoading>;
  return (
    <StepGuardProvider>
      <div className="flex flex-col gap-2">
        <Link
          href="/campaigns"
          className="tap-room text-sm text-muted-foreground hover:text-foreground"
        >
          ← {t("campaigns.backToList")}
        </Link>
        <Suspense fallback={loading}>
          <CampaignHeader params={params} />
        </Suspense>
      </div>
      <Suspense fallback={loading}>{children}</Suspense>
    </StepGuardProvider>
  );
}

async function CampaignHeader({ params }: Pick<LayoutProps<"/campaigns/[campaignId]">, "params">) {
  const [{ campaignId }, { membership }, t] = await Promise.all([
    params,
    requireMember(),
    getTranslations("campaigns"),
  ]);
  if (!z.uuid().safeParse(campaignId).success) notFound();
  const [campaign, tSample] = await Promise.all([
    getCampaign(membership.workspaceId, campaignId),
    getTranslations("sampleData.campaign"),
  ]);
  if (!campaign) notFound();
  const [progress, unmarkable] = await Promise.all([
    getCampaignProgress(membership.workspaceId, campaign.id, campaign.status),
    campaignDownloadIsUnmarkable(membership.workspaceId, campaign),
  ]);

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <PageTitle tagline={progress.status === "completed" ? "campaignDone" : "campaign"}>
          {campaign.name}
        </PageTitle>
        <Badge variant="outline">{t(`status.${progress.status}`)}</Badge>
        {campaign.isSample ? (
          <SampleBadge />
        ) : (
          <div className="ms-auto">
            <CopyCampaign
              action={copyCampaignAction.bind(null, campaign.id)}
              campaignId={campaign.id}
              campaignName={campaign.name}
            />
          </div>
        )}
      </div>
      <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-muted-foreground">
        <div className="flex gap-1">
          <dt>{t(campaign.releaseId === null ? "header.track" : "header.release")}</dt>
          <dd className="min-w-0 text-foreground">
            {trackLabel(campaign.trackTitle, campaign.trackVersion)}
          </dd>
        </div>
        {campaign.accountFromEmail === null ? null : (
          <div className="flex gap-1">
            <dt>{t("header.from")}</dt>
            <dd className="min-w-0 text-foreground">{campaign.accountFromEmail}</dd>
          </div>
        )}
        <div className="flex gap-1">
          <dt>{t("header.links")}</dt>
          <dd className="min-w-0 text-foreground">
            {t("header.linkTerms", {
              days: campaign.linkExpiryDays,
              download: !campaign.allowDownload
                ? "off"
                : campaign.feedbackBeforeDownload
                  ? "feedback"
                  : "on",
            })}
          </dd>
        </div>
        <div className="flex gap-1">
          <dt>{t("header.plays")}</dt>
          <dd className="min-w-0 text-foreground">
            {campaign.playLimit === null
              ? t("header.noPlayLimit")
              : t("header.playLimit", { count: campaign.playLimit })}
          </dd>
        </div>
      </dl>
      {unmarkable ? (
        <Alert role="note">
          <AlertTitle>
            {t(campaign.releaseId === null ? "unmarkable.title" : "unmarkable.releaseTitle")}
          </AlertTitle>
          <AlertDescription>
            {t(
              campaign.releaseId === null
                ? "unmarkable.description"
                : "unmarkable.releaseDescription",
            )}
          </AlertDescription>
        </Alert>
      ) : null}
      {campaign.isSample ? (
        <Alert role="note">
          <AlertTitle>{tSample("title")}</AlertTitle>
          <AlertDescription>{tSample("description")}</AlertDescription>
        </Alert>
      ) : (
        // A sample campaign is finished and read-only: only its review shows.
        <StepNav
          campaignId={campaign.id}
          done={stepsDone({
            recipients: progress.recipients,
            messageWritten: campaign.subjectTemplate !== null,
            drafts: progress.drafts,
          })}
        />
      )}
    </>
  );
}
